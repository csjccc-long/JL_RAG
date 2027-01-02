#
#  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
#
#  Licensed under the Apache License, Version 2.0 (the "License");
#  you may not use this file except in compliance with the License.
#  You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
#  Unless required by applicable law or agreed to in writing, software
#  distributed under the License is distributed on an "AS IS" BASIS,
#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#  See the License for the specific language governing permissions and
#  limitations under the License.
#

import json
import logging
import math
import os
import re
import tempfile
from copy import deepcopy
from types import SimpleNamespace

from quart import Response, request
from werkzeug.exceptions import BadRequest

from api.apps import current_user, login_required
from api.apps.restful_apis._generation_params import merge_generation_config, pop_generation_config, resolve_llm_setting
from api.db.joint_services.tenant_model_service import (
    get_api_key,
    get_composite_model_name_by_id,
    get_model_config_by_id,
    get_tenant_default_model_by_type,
    resolve_model_config,
    resolve_model_id,
)
from api.db.services.chunk_feedback_service import ChunkFeedbackService
from api.db.services.conversation_service import ConversationService, structure_answer
from api.db.services.dialog_service import DialogService, gen_mindmap, rag_agent
from api.db.services.knowledgebase_service import KnowledgebaseService, validate_dataset_embedding_models
from api.db.services.langfuse_service import TenantLangfuseService
from api.db.services.llm_service import LLMBundle
from api.db.services.search_service import SearchService
from api.db.services.user_service import TenantService, UserTenantService
from api.utils.api_utils import (
    check_duplicate_ids,
    get_data_error_result,
    get_json_result,
    get_request_json,
    server_error_response,
    validate_request,
)
from api.utils.pagination_utils import validate_rest_api_ids, validate_rest_api_page, validate_rest_api_page_size, DEFAULT_PAGE, DEFAULT_PAGE_SIZE
from common.constants import LLMType, RetCode, StatusEnum
from common.langfuse_trace import normalize_trace_id, report_score
from common import settings
from common.misc_utils import get_uuid, thread_pool_exec
from memory.config import MODE_OFF
from memory.router import get_memory_router
from rag.prompts.generator import chunks_format
from rag.prompts.template import load_prompt


def _attach_trace_id(conv, trace_id):
    """Stamp the business trace id on the last assistant message.

    The feedback endpoint later reads it back to score the Langfuse trace.
    """
    if not conv or not trace_id or not conv.message:
        return
    for message in reversed(conv.message):
        if message.get("role") == "assistant":
            message["trace_id"] = trace_id
            return


def _report_feedback_score(tenant_id, trace_id, thumbup, comment=""):
    """Mirror a thumbs up/down into Langfuse as a boolean score (best effort)."""
    keys = TenantLangfuseService.filter_by_tenant(tenant_id=tenant_id)
    return report_score(
        keys,
        trace_id=trace_id,
        name="user_feedback",
        value=1.0 if thumbup else 0.0,
        comment=comment,
    )


def _sanitize_json_floats(obj):
    """将 NaN/Infinity 浮点数替换为 None，使结果符合 RFC 8259 JSON 规范。

    json.dumps 默认会输出字面量标记 NaN/Infinity（allow_nan=True）。这些标记是 Python JSON 的有效输出，
    但不符合 JSON 规范，下游代理 / Go 消费者会拒绝该响应，报错 failed to encode response: json: unsupported value: NaN（修复 #15245）。
    当聚合操作在空集上运行或相似度分母为零时，检索分数（similarity、vector_similarity、term_similarity）
    可能变为 NaN，因此聊天补全流是实际触发此问题的场景。

    单独使用 isinstance(obj, float) 可以捕获 Python float 和 numpy.float64（float 的子类），
    但会漏掉 numpy.float32 / numpy.float16 以及任何其他鸭子类型数值。通过 try/except 块调用 math.isnan/isinf 进行检测，
    这样任何可进行数学求值的对象都会被清理——而无需修改上游调用方（如 chunks_format 或 rag/nlp/search.py）。
    """
    try:
        if math.isnan(obj) or math.isinf(obj):
            return None
    except TypeError:
        pass
    if isinstance(obj, dict):
        return {k: _sanitize_json_floats(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_json_floats(v) for v in obj]
    if isinstance(obj, tuple):
        return tuple(_sanitize_json_floats(v) for v in obj)
    return obj

# 对于聊天补全流，我们使用默认的 prompt_config，其中包含一个系统提示，要求模型总结数据集内容以回答问题，并在数据集内容与问题无关时提供特定的响应。
"""
系统提示词（system）：
    你是一个智能助手。请总结数据集的内容以回答问题。“请列出数据集中的数据并详细作答。当所有数据集内容与问题无关时，
    你的回答必须包含句子”The answer you are looking for is not found in the dataset!“。答案需要考虑聊天历史。

    以下是知识库：

    {knowledge}

    以上是知识库。
开场白（prologue）：
    你好！我是你的助手。有什么我可以帮你的吗？
parameters：
    knowledge：知识库，包含知识库内容。
    date：日期，包含知识库内容。
    optional：参数是否可选。
empty_response：当没有找到相关的内容时，返回的默认响应。
quote：是否引用知识库内容。
tts：是否使用 TTS 播放响应。
refine_multiturn：是否对多轮对话进行修正。
"""
_DEFAULT_PROMPT_CONFIG = {
    "system": (
        "You are an intelligent assistant. Please summarize the content of the dataset to answer the question. "
        "Please list the data in the dataset and answer in detail. When all dataset content is irrelevant to the "
        'question, your answer must include the sentence "The answer you are looking for is not found in the dataset!" '
        "Answers need to consider chat history.\n"
        "      Here is the knowledge base:\n"
        "      {knowledge}\n"
        "      The above is the knowledge base."
    ),
    "prologue": "Hi! I'm your assistant. What can I do for you?",
    "parameters": [{"key": "knowledge", "optional": False}, {"key": "date", "optional": True}],
    "empty_response": "Sorry! No relevant content was found in the knowledge base!",
    "quote": True,
    "tts": False,
    "refine_multiturn": True,
}

# 对于直接聊天，我们使用默认的 prompt_config，其中包含一个系统提示，要求模型总结数据集内容以回答问题。
_DEFAULT_DIRECT_CHAT_PROMPT_CONFIG = {
    "system": "",
    "prologue": "",
    "parameters": [],
    "empty_response": "",
    "quote": False,
    "tts": False,
    "refine_multiturn": True,
}
# 用于 RAG 模型的默认重排序模型集合。包含两个模型：BAAI/bge-reranker-v2-m3 和 maidalun1020/bce-reranker-base_v1。
_DEFAULT_RERANK_MODELS = {"BAAI/bge-reranker-v2-m3", "maidalun1020/bce-reranker-base_v1"}
#定义聊天补全流中使用的字段
_READONLY_FIELDS = {"id", "tenant_id", "created_by", "create_time", "create_date", "update_time", "update_date"}
#定义聊天补全流中可持久化的字段
_PERSISTED_FIELDS = set(DialogService.model._meta.fields)


def _build_chat_response(chat):
    """将聊天对象转换为 API 响应。

    :param chat: 聊天对象
    :return: 聊天对象转换后的 API 响应
    """

    data = chat.to_dict() if hasattr(chat, "to_dict") else dict(chat)
    kb_ids, kb_names = _resolve_kb_names(data.get("kb_ids", []))
    data["dataset_ids"] = kb_ids
    data.pop("kb_ids", None)
    data["kb_names"] = kb_names
    return data


def _resolve_kb_names(kb_ids):
    """解析知识库 ID 为名称。

    :param kb_ids: 知识库 ID
    :return: 知识库 ID 和名称
    """

    ids, names = [], []
    for kb_id in kb_ids or []:
        ok, kb = KnowledgebaseService.get_by_id(kb_id)
        if not ok or kb.status != StatusEnum.VALID.value:
            continue
        ids.append(kb_id)
        names.append(kb.name)
    return ids, names


def _has_knowledge_placeholder(prompt_config):
    """检查系统提示中是否包含知识库占位符。

    :param prompt_config: 提示配置
    :return: 是否包含知识库占位符
    """

    return "{knowledge}" in (prompt_config or {}).get("system", "")


def _validate_name(name, *, required=True):
    """验证聊天名称。

    :param name: 聊天名称
    :param required: 是否必填
    :return: 验证结果
    """

    if name is None:
        if required:
            return None, "`name` is required"
        return None, None
    if not isinstance(name, str):
        return None, "chat name must be a string"
    name = name.strip()
    if not name:
        return None, "`name` is required" if required else "`name` cannot be empty"
    if len(name.encode("utf-8")) > 255:
        return None, f"chat name length is {len(name.encode('utf-8'))} which is larger than 255"
    return name, None


def _validate_prompt_parameters(prompt_config):
    """验证提示参数。

    :param prompt_config: 提示配置
    :return: 验证结果
    """
    parameters = prompt_config.get("parameters")
    if not isinstance(parameters, list):
        return None

    keys = []
    for parameter in parameters:
        if not isinstance(parameter, dict):
            continue
        key = parameter.get("key")
        if key is None:
            continue
        if key in keys:
            return f"`parameters` contains duplicate key: {key}"
        keys.append(key)
    return None


def _build_session_response(conv: dict) -> dict:
    """将会话对象转换为 API 响应。

    :param conv: 会话对象
    :return: 会话对象转换后的 API 响应
    """
    conv = dict(conv)
    conv["chat_id"] = conv.pop("dialog_id", conv.get("chat_id"))
    conv["messages"] = conv.pop("message", conv.get("messages", []))
    return conv


async def _ensure_owned_chat(chat_id):
    """确保会话属于当前用户。

    :param chat_id: 会话 ID
    :return: 会话对象
    """

    return await thread_pool_exec(DialogService.query, tenant_id=current_user.id, id=chat_id, status=StatusEnum.VALID.value)


def _build_default_completion_dialog():
    """构建默认的聊天补全对话。

    :return: 默认的聊天补全对话
    """
    return SimpleNamespace(
        tenant_id=current_user.id,
        llm_id="",
        tenant_llm_id=None,
        llm_setting={},
        prompt_config=deepcopy(_DEFAULT_DIRECT_CHAT_PROMPT_CONFIG),
        kb_ids=[],
        top_n=6,
        top_k=1024,
        rerank_id="",
        similarity_threshold=0.1,
        vector_similarity_weight=0.3,
        meta_data_filter=None,
    )


_SESSION_NAME_MAX_LEN = 40
_SESSION_NAME_SPLIT = re.compile(r"[。！？!?；;\n]")
_SESSION_NAME_TRAILING_REF = re.compile(r"(?:\s*\[[A-Za-z]{0,2}\d+(?:-\d+)?\])+$")
_SESSION_NAME_WORD = re.compile(r"[0-9A-Za-z\u4e00-\u9fff]")


def _derive_session_name(content, default="New session"):
    """从用户的第一句提问推断会话标题。

    规则：剥离 ERP 拼接的「【历史对话】/【当前问题】」包装与文末的
    「[r2-6]」这类引用标记，压缩空白后取第一句，超过 40 个字符时截断。

    :param content: 首条用户消息内容
    :param default: 无法提取时返回的兜底标题
    :return: 会话标题
    """
    if not isinstance(content, str):
        return default
    text = content
    if "【当前问题】" in text:
        text = text.rsplit("【当前问题】", 1)[1]
    text = re.sub(r"\s+", " ", text).strip()
    text = _SESSION_NAME_TRAILING_REF.sub("", text).strip()
    if not text:
        return default
    title = text
    match = _SESSION_NAME_SPLIT.search(text)
    if match:
        # 问号/叹号保留，句号、分号、换行则截断。
        end = match.end() if match.group() in "？?！!" else match.start()
        title = text[:end].strip()
    if not _SESSION_NAME_WORD.search(title):
        # 首句只剩标点等无意义符号时，退回整段内容。
        title = text
    if not _SESSION_NAME_WORD.search(title):
        return default
    if len(title) > _SESSION_NAME_MAX_LEN:
        cut = title[:_SESSION_NAME_MAX_LEN - 1]
        if " " in cut[10:]:
            cut = cut[: cut.rfind(" ")]
        title = cut.rstrip(" ,，、") + "…"
    return title


async def _create_session_for_completion(chat_id, dialog, user_id, save_session=True, name=None):
    """为聊天补全对话创建会话。

    :param chat_id: 聊天 ID
    :param dialog: 聊天补全对话
    :param user_id: 用户 ID
    :param save_session: 是否保存会话
    :param name: 会话标题，缺省时回退为 "New session"
    :return: 会话对象
    """

    conv = {
        "id": get_uuid(),
        "dialog_id": chat_id,
        "name": name or "New session",
        "message": [{"role": "assistant", "content": dialog.prompt_config.get("prologue", "")}],
        "user_id": user_id,
        "reference": [],
    }
    if not save_session:
        conv["id"] = None
        return SimpleNamespace(**conv)
    await thread_pool_exec(ConversationService.save, **conv)
    ok, conv_obj = await thread_pool_exec(ConversationService.get_by_id, conv["id"])
    if not ok:
        raise LookupError("Fail to create a session!")
    return conv_obj


def _get_bool_request_flag(req, *names, default=False):
    """获取布尔请求参数。

    :param req: 请求参数
    :param names: 参数名称
    :param default: 默认值
    :return: 参数值
    """
    for name in names:
        if name not in req:
            continue
        value = req.pop(name)
        if isinstance(value, str):
            return value.strip().lower() in {"1", "true", "yes", "on"}
        return bool(value)
    return default


def _normalize_completion_messages(req):
    """归一化补全消息。

    :param req: 请求参数
    :return: 归一化后的消息
    """

    messages = req.get("messages")
    if messages is None:
        question = req.get("question")
        if question is None:
            return None, get_data_error_result(
                code=RetCode.ARGUMENT_ERROR,
                message="required argument are missing: messages",
            )
        messages = [{"role": "user", "content": question}]
        if req.get("files"):
            messages[-1]["files"] = req["files"]

    if not isinstance(messages, list) or not messages:
        return None, get_data_error_result(
            code=RetCode.ARGUMENT_ERROR,
            message="`messages` must be a non-empty list.",
        )

    for message in messages:
        if not isinstance(message, dict):
            return None, get_data_error_result(
                code=RetCode.ARGUMENT_ERROR,
                message="Every item in `messages` must be an object.",
            )
        if "role" not in message or "content" not in message:
            return None, get_data_error_result(
                code=RetCode.ARGUMENT_ERROR,
                message="Every item in `messages` must include `role` and `content`.",
            )

    msg = []
    for m in messages:
        if m["role"] == "system":
            continue
        if m["role"] == "assistant" and not msg:
            continue
        msg.append(m)

    if not msg:
        return None, get_data_error_result(
            code=RetCode.ARGUMENT_ERROR,
            message="`messages` must contain a user message.",
        )
    if msg[-1]["role"] != "user":
        return None, get_data_error_result(
            code=RetCode.ARGUMENT_ERROR,
            message="The last message must be from user.",
        )
    if not msg[-1].get("id"):
        msg[-1]["id"] = get_uuid()

    # 到目前为止，message 和 msg 共享同一份副本。
    return (messages, msg), None


def _llm_model_type(llm_setting):
    """获取 LLM 模型类型。

    :param llm_setting: LLM 设置
    :return: LLM 模型类型
    """
    model_type = (llm_setting or {}).get("model_type")
    if isinstance(model_type, list):
        return "vision" if "vision" in model_type else "chat"
    return model_type if isinstance(model_type, str) and model_type in {"chat", "vision"} else "chat"


async def _normalize_model_pair(req, tenant_id, name_field, id_field, model_type):
    """验证并同步模型名称及其租户模型ID。
    1.  两个都没传 → 无事发生
    2. 类型校验（必须是字符串）
    3. 如果传了 model_id → 查 DB，确认存在且属于该租户
    4. 如果传了 model_name → 解析它：
    a. 先当成 model_id 查
    b. 查不到 → 当成“显示名”去解析
    5. 如果两个都传 → 必须指向同一个模型
    6. 如果只传一个 → 自动补全另一个
    7. 如果清空一个 → 同步清空另一个
    """
    if name_field not in req and id_field not in req:
        return None

    model_name = req.get(name_field)
    model_id = req.get(id_field)
    resolved_name_id = None

    if model_name is not None and not isinstance(model_name, str):
        return f"`{name_field}` must be a string"
    if model_id is not None and not isinstance(model_id, str):
        return f"`{id_field}` must be a tenant model id"

    if model_id:
        try:
            await thread_pool_exec(get_model_config_by_id, tenant_id, model_type, model_id)
        except LookupError as e:
            logging.error("Fail to get %s config by tenant model id %s: %s", model_type, model_id, e)
            return f"`{id_field}` must be a valid tenant model id"

    if model_name:
        if model_type == "rerank" and model_name.split("@")[0] in _DEFAULT_RERANK_MODELS:
            if model_id:
                return f"`{name_field}` and `{id_field}` must refer to the same model"
        else:
            try:
                #名称字段可能已经包含租户模型ID。先严格解析它，然后回退到复合模型名称。
                try:
                    await thread_pool_exec(get_model_config_by_id, tenant_id, model_type, model_name)
                    resolved_name_id = model_name
                except LookupError:
                    resolved_name_id = await thread_pool_exec(resolve_model_id, tenant_id, model_type, model_name)
            except LookupError as e:
                logging.error("Fail to resolve %s %s: %s", name_field, model_name, e)
                return f"`{name_field}` {model_name} doesn't exist"

    if model_id and model_name:
        if resolved_name_id != model_id:
            return f"`{name_field}` and `{id_field}` must refer to the same model"
    elif model_name:
        req[id_field] = resolved_name_id
    elif model_id:
        try:
            req[name_field] = await thread_pool_exec(get_composite_model_name_by_id, model_id)
        except LookupError as e:
            logging.error("Fail to get composite name for %s %s: %s", id_field, model_id, e)
            return f"`{id_field}` must be a valid tenant model id"
    else:
        # 清除一侧时，不得在另一侧留下过期的ID/名称。
        req[id_field] = None
        req[name_field] = ""

    return None


# def _validate_prompt_config(prompt_config):
#     for parameter in prompt_config.get("parameters", []):
#         if parameter.get("optional"):
#             continue
#         if prompt_config.get("system", "").find("{%s}" % parameter["key"]) < 0:
#             return f"Parameter '{parameter['key']}' is not used"
#     return None


async def _validate_dataset_ids(dataset_ids, tenant_id):
    """验证数据集 ID。

    :param dataset_ids: 数据集 ID 列表
    :param tenant_id: 租户 ID
    :return: 验证结果
    """
    #**“批量校验 Embedding 模型一致性”，意思是：
    #强制要求一次检索中涉及的所有知识库（Dataset），必须使用“同一个 Embedding 模型”生成的向量，否则向量之间的相似度计算在数学上是无效的，检索结果会完全不可信。**
    if dataset_ids is None:
        return []
    if not isinstance(dataset_ids, list):
        return "`dataset_ids` should be a list."

    normalized_ids = [dataset_id for dataset_id in dataset_ids if dataset_id]
    kbs = []
    for dataset_id in normalized_ids:
        if not await thread_pool_exec(KnowledgebaseService.accessible, kb_id=dataset_id, user_id=tenant_id):
            return f"You don't own the dataset {dataset_id}"
        matches = await thread_pool_exec(KnowledgebaseService.query, id=dataset_id)
        if not matches:
            return f"You don't own the dataset {dataset_id}"
        kb = matches[0]
        if kb.chunk_num == 0:
            return f"The dataset {dataset_id} doesn't own parsed file"
        kbs.append(kb)

    err = validate_dataset_embedding_models(kbs)
    if err:
        return err

    return normalized_ids


def _apply_prompt_defaults(req):
    """将默认的提示配置应用到请求中。"""
    prompt_config = req.setdefault("prompt_config", {})
    for key, value in _DEFAULT_PROMPT_CONFIG.items():
        temp = prompt_config.get(key)
        if (key == "system" and not temp) or key not in prompt_config:
            prompt_config[key] = deepcopy(value)

    if req.get("kb_ids") and not prompt_config.get("parameters") and "{knowledge}" in prompt_config.get("system", ""):
        prompt_config["parameters"] = [{"key": "knowledge", "optional": False}]
    if not any(p.get("key") == "date" for p in prompt_config.get("parameters", [])):
        prompt_config.setdefault("parameters", []).append({"key": "date", "optional": True})


@manager.route("/chats", methods=["POST"])  # noqa: F821
@login_required
async def create():
    """创建一个chat。
    1. 鉴权（当前用户）
    2. 校验租户存在
    3. 禁止前端伪造 tenant_id
    4. 校验并清洗 name
    5. 校验并准入 dataset_ids（知识库）
    6. 设置默认 LLM / Rerank
    7. 模型名称 ↔ ID 一致性校验（核心）
    8. Prompt 配置校验与补全
    9. 设置默认值（兜底）
    10. 字段白名单 + 只读字段清理
    11. 唯一性校验（同名检查）
    12. 持久化（生成 UUID）
    13. 返回标准化响应
    """
    try:
        req = await get_request_json()
        ok, tenant = TenantService.get_by_id(current_user.id)
        if not ok:
            return get_data_error_result(message="Tenant not found!")

        # 验证不应提供 tenant_id
        if req.get("tenant_id"):
            return get_data_error_result(message="`tenant_id` must not be provided")

        # 验证名称
        name, err = _validate_name(req.get("name"), required=True)
        if err:
            return get_data_error_result(message=err)
        req["name"] = name

        if "dataset_ids" in req:
            kb_ids = await _validate_dataset_ids(req.get("dataset_ids"), current_user.id)
            if isinstance(kb_ids, str):
                return get_data_error_result(message=kb_ids)
            req["kb_ids"] = kb_ids
            req.pop("dataset_ids", None)

        if req.get("llm_id") is None and req.get("tenant_llm_id") is None:
            req["llm_id"] = tenant.tenant_llm_id
        if "rerank_id" not in req and "tenant_rerank_id" not in req:
            req["rerank_id"] = ""

        err = await _normalize_model_pair(req, current_user.id, "llm_id", "tenant_llm_id", _llm_model_type(req.get("llm_setting")))
        if err:
            return get_data_error_result(message=err)
        err = await _normalize_model_pair(req, current_user.id, "rerank_id", "tenant_rerank_id", "rerank")
        if err:
            return get_data_error_result(message=err)

        if "prompt_config" in req:
            if not isinstance(req["prompt_config"], dict):
                return get_data_error_result(message="`prompt_config` should be an object.")
            err = _validate_prompt_parameters(req["prompt_config"])
            if err:
                return get_data_error_result(message=err)
            # err = _validate_prompt_config(req["prompt_config"])
            # if err:
            #     return get_data_error_result(message=err)

        req.setdefault("kb_ids", [])
        req.setdefault("llm_id", tenant.tenant_llm_id)
        if req["llm_id"] is None:
            req["llm_id"] = tenant.tenant_llm_id
        req.setdefault("llm_setting", {})
        req.setdefault("description", "A helpful Assistant")
        req.setdefault("top_n", 6)
        req.setdefault("top_k", 1024)
        req.setdefault("rerank_id", "")
        req.setdefault("similarity_threshold", 0.1)
        req.setdefault("vector_similarity_weight", 0.3)
        req.setdefault("icon", "")
        _apply_prompt_defaults(req)
        # err = _validate_prompt_config(req["prompt_config"])
        # if err:
        #     return get_data_error_result(message=err)

        req = {field: value for field, value in req.items() if field in _PERSISTED_FIELDS}
        for field in _READONLY_FIELDS:
            req.pop(field, None)

        if DialogService.query(
            name=req["name"],
            tenant_id=current_user.id,
            status=StatusEnum.VALID.value,
        ):
            return get_data_error_result(message="duplicated chat name in creating chat")

        req["id"] = get_uuid()
        req["tenant_id"] = current_user.id
        if not DialogService.save(**req):
            return get_data_error_result(message="Failed to create chat.")

        ok, chat = DialogService.get_by_id(req["id"])
        if not ok:
            return get_data_error_result(message="Failed to retrieve created chat.")
        return get_json_result(data=_build_chat_response(chat))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats", methods=["GET"])  # noqa: F821
@login_required
async def list_chats():
    """列出当前用户的所有chat。
    1. 解析查询参数（id / name / keywords / 排序 / 分页）
    2. 参数合法性校验
    3. 判断是否按 owner_ids 过滤
    4. 调用 DialogService 查 DB
    5. 内存级二次过滤（owner_ids）
    6. 内存级分页（owner_ids 场景）
    7. 构建标准化响应
    """
    chat_id = request.args.get("id")
    name = request.args.get("name")
    keywords = request.args.get("keywords", "")
    orderby = request.args.get("orderby", "create_time")
    desc = request.args.get("desc", "true").lower() != "false"
    owner_ids = request.args.getlist("owner_ids")
    exact_filters = {"id": chat_id, "name": name}
    if chat_id or name:
        keywords = ""

    if orderby not in ("create_time", "update_time", "name"):
        return get_json_result(code=RetCode.ARGUMENT_ERROR, message=f"invalid orderby field: {orderby}")

    try:
        validate_rest_api_ids(owner_ids, "owner_ids")
    except ValueError as ex:
        return get_json_result(code=RetCode.ARGUMENT_ERROR, message=str(ex))

    try:
        # 无效或负数的分页值会回退到默认值，而不是泄露内部转换/SQL错误
        page_number = validate_rest_api_page(request.args.get("page", DEFAULT_PAGE))
        items_per_page = validate_rest_api_page_size(request.args.get("page_size", DEFAULT_PAGE_SIZE))

        if owner_ids:
            chats, total = await thread_pool_exec(
                DialogService.get_by_tenant_ids,
                owner_ids,
                current_user.id,
                0,
                0,
                orderby,
                desc,
                keywords,
                **exact_filters,
            )
            chats = [chat for chat in chats if chat["tenant_id"] in owner_ids]
            total = len(chats)
            if page_number and items_per_page:
                start = (page_number - 1) * items_per_page
                chats = chats[start : start + items_per_page]
        else:
            chats, total = await thread_pool_exec(
                DialogService.get_by_tenant_ids,
                [],
                current_user.id,
                page_number,
                items_per_page,
                orderby,
                desc,
                keywords,
                **exact_filters,
            )

        return get_json_result(data={"chats": [_build_chat_response(chat) for chat in chats], "total": total})
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>", methods=["GET"])  # noqa: F821
@login_required
async def get_chat(chat_id):
    """获取指定chat。
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 DialogService 查 DB
    4. 构建标准化响应
    """
    try:
        tenants = await thread_pool_exec(UserTenantService.query, user_id=current_user.id)
        for tenant in tenants:
            if await thread_pool_exec(
                DialogService.query,
                tenant_id=tenant.tenant_id,
                id=chat_id,
                status=StatusEnum.VALID.value,
            ):
                break
        else:
            return get_json_result(
                data=False,
                message="no authorization",
                code=RetCode.AUTHENTICATION_ERROR,
            )

        ok, chat = await thread_pool_exec(DialogService.get_by_id, chat_id)
        if not ok:
            return get_data_error_result(message="Chat not found!")
        return get_json_result(data=_build_chat_response(chat))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>", methods=["PUT"])  # noqa: F821
@login_required
async def update_chat(chat_id):
    """更新指定chat。
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取当前聊天
    4. 参数合法性校验
    5. 调用 DialogService 更新 DB
    6. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)

    try:
        req = await get_request_json()
        ok, tenant = TenantService.get_by_id(current_user.id)
        if not ok:
            return get_data_error_result(message="Tenant not found!")

        ok, current_chat = DialogService.get_by_id(chat_id)
        if not ok:
            return get_data_error_result(message="Chat not found!")
        current_chat = current_chat.to_dict()

        if req.get("tenant_id"):
            return get_data_error_result(message="`tenant_id` must not be provided")

        if "name" in req:
            name, err = _validate_name(req.get("name"), required=True)
            if err:
                return get_data_error_result(message=err)
            req["name"] = name

        if "dataset_ids" in req:
            kb_ids = await _validate_dataset_ids(req.get("dataset_ids"), current_user.id)
            if isinstance(kb_ids, str):
                return get_data_error_result(message=kb_ids)
            req["kb_ids"] = kb_ids
            req.pop("dataset_ids", None)

        effective_llm_setting = req.get("llm_setting", current_chat.get("llm_setting", {}))
        err = await _normalize_model_pair(req, current_user.id, "llm_id", "tenant_llm_id", _llm_model_type(effective_llm_setting))
        if err:
            return get_data_error_result(message=err)
        err = await _normalize_model_pair(req, current_user.id, "rerank_id", "tenant_rerank_id", "rerank")
        if err:
            return get_data_error_result(message=err)

        if "prompt_config" in req:
            if not isinstance(req["prompt_config"], dict):
                return get_data_error_result(message="`prompt_config` should be an object.")
            err = _validate_prompt_parameters(req["prompt_config"])
            if err:
                return get_data_error_result(message=err)
            # err = _validate_prompt_config(req["prompt_config"])
            # if err:
            #     return get_data_error_result(message=err)

        # prompt_config = req.get("prompt_config", {})
        # if not prompt_config:
        #     prompt_config = current_chat.get("prompt_config", {})
        # kb_ids = req.get("kb_ids", current_chat.get("kb_ids", []))
        # if not kb_ids and not prompt_config.get("tavily_api_key") and _has_knowledge_placeholder(prompt_config):
        #     return get_data_error_result(message="Please remove `{knowledge}` in system prompt since no dataset / Tavily used here.")
        req = {field: value for field, value in req.items() if field in _PERSISTED_FIELDS}
        for field in _READONLY_FIELDS:
            req.pop(field, None)

        if (
            "name" in req
            and req["name"].lower() != current_chat["name"].lower()
            and DialogService.query(
                name=req["name"],
                tenant_id=current_user.id,
                status=StatusEnum.VALID.value,
            )
        ):
            return get_data_error_result(message="duplicated chat name")

        if not DialogService.update_by_id(chat_id, req):
            return get_data_error_result(message="Chat not found!")

        ok, chat = DialogService.get_by_id(chat_id)
        if not ok:
            return get_data_error_result(message="Failed to retrieve updated chat.")
        return get_json_result(data=_build_chat_response(chat))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>", methods=["PATCH"])  # noqa: F821
@login_required
async def patch_chat(chat_id):
    """更新指定聊天（部分字段）
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取当前聊天
    4. 构建参数
    5. 调用 DialogService 更新 DB
    6. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)

    try:
        req = await get_request_json()
        ok, tenant = TenantService.get_by_id(current_user.id)
        if not ok:
            return get_data_error_result(message="Tenant not found!")

        ok, current_chat = DialogService.get_by_id(chat_id)
        if not ok:
            return get_data_error_result(message="Chat not found!")
        current_chat = current_chat.to_dict()

        if "name" in req:
            name, err = _validate_name(req.get("name"), required=False)
            if err:
                return get_data_error_result(message=err)
            if name is not None:
                req["name"] = name

        if "dataset_ids" in req:
            kb_ids = await _validate_dataset_ids(req.get("dataset_ids"), current_user.id)
            if isinstance(kb_ids, str):
                return get_data_error_result(message=kb_ids)
            req["kb_ids"] = kb_ids
            req.pop("dataset_ids", None)

        if "llm_setting" in req:
            if not isinstance(req["llm_setting"], dict):
                return get_data_error_result(message="`llm_setting` should be an object.")
            llm_setting = deepcopy(current_chat.get("llm_setting") or {})
            llm_setting.update(req["llm_setting"])
            req["llm_setting"] = llm_setting

        effective_llm_setting = req.get("llm_setting", current_chat.get("llm_setting", {}))
        err = await _normalize_model_pair(req, current_user.id, "llm_id", "tenant_llm_id", _llm_model_type(effective_llm_setting))
        if err:
            return get_data_error_result(message=err)
        err = await _normalize_model_pair(req, current_user.id, "rerank_id", "tenant_rerank_id", "rerank")
        if err:
            return get_data_error_result(message=err)

        if "prompt_config" in req:
            if not isinstance(req["prompt_config"], dict):
                return get_data_error_result(message="`prompt_config` should be an object.")
            err = _validate_prompt_parameters(req["prompt_config"])
            if err:
                return get_data_error_result(message=err)
            prompt_config = deepcopy(current_chat.get("prompt_config", {}))
            prompt_config.update(req["prompt_config"])
            req["prompt_config"] = prompt_config
            # err = _validate_prompt_config(prompt_config)
            # if err:
            #     return get_data_error_result(message=err)

        # if "prompt_config" in req or "kb_ids" in req:
        #     prompt_config = req.get("prompt_config", current_chat.get("prompt_config", {}))
        #     kb_ids = req.get("kb_ids", current_chat.get("kb_ids", []))
        #     if not kb_ids and not prompt_config.get("tavily_api_key") and _has_knowledge_placeholder(prompt_config):
        #         return get_data_error_result(message="Please remove `{knowledge}` in system prompt since no dataset / Tavily used here.")

        req = {field: value for field, value in req.items() if field in _PERSISTED_FIELDS}
        for field in _READONLY_FIELDS:
            req.pop(field, None)

        if (
            "name" in req
            and req["name"].lower() != current_chat["name"].lower()
            and DialogService.query(
                name=req["name"],
                tenant_id=current_user.id,
                status=StatusEnum.VALID.value,
            )
        ):
            return get_data_error_result(message="duplicated chat name")

        if not DialogService.update_by_id(chat_id, req):
            return get_data_error_result(message="Failed to update chat.")

        ok, chat = DialogService.get_by_id(chat_id)
        if not ok:
            return get_data_error_result(message="Failed to retrieve updated chat.")
        return get_json_result(data=_build_chat_response(chat))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>", methods=["DELETE"])  # noqa: F821
@login_required
async def delete_chat(chat_id):
    """删除指定聊天
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 DialogService 更新 DB
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)

    try:
        if not DialogService.update_by_id(chat_id, {"status": StatusEnum.INVALID.value}):
            return get_data_error_result(message=f"Failed to delete chat {chat_id}")
        return get_json_result(data=True)
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats", methods=["DELETE"])  # noqa: F821
@login_required
async def bulk_delete_chats():
    """批量删除聊天
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 DialogService 批量更新 DB
    4. 构建标准化响应
    """
    req = await get_request_json()
    if not req:
        return get_json_result(data={})

    ids = req.get("ids")
    if not ids:
        if req.get("delete_all") is True:
            ids = [chat.id for chat in DialogService.query(tenant_id=current_user.id, status=StatusEnum.VALID.value)]
            if not ids:
                return get_json_result(data={})
        else:
            # keep backward compatibility, DELETE with chat_id in request body
            chat_id = req.get("chat_id")
            if chat_id:
                try:
                    if not DialogService.update_by_id(chat_id, {"status": StatusEnum.INVALID.value}):
                        return get_data_error_result(message=f"Failed to delete chat {chat_id}")
                    return get_json_result(data=True)
                except Exception as ex:
                    return server_error_response(ex)
            return get_json_result(data={})

    errors = []
    success_count = 0
    unique_ids, duplicate_messages = check_duplicate_ids(ids, "chat")

    for chat_id in unique_ids:
        if not await _ensure_owned_chat(chat_id):
            errors.append(f"Chat({chat_id}) not found.")
            continue
        success_count += DialogService.update_by_id(chat_id, {"status": StatusEnum.INVALID.value})

    all_errors = errors + duplicate_messages
    if all_errors:
        if success_count > 0:
            return get_json_result(
                data={"success_count": success_count, "errors": all_errors},
                message=f"Partially deleted {success_count} chats with {len(all_errors)} errors",
            )
        return get_data_error_result(message="; ".join(all_errors))

    return get_json_result(data={"success_count": success_count})


@manager.route("/chats/<chat_id>/sessions", methods=["POST"])  # noqa: F821
@login_required
async def create_session(chat_id):
    """为已认证的用户创建给定聊天的新对话会话
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 DialogService 获取该聊天
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        req = await get_request_json()
        ok, dia = DialogService.get_by_id(chat_id)
        if not ok:
            return get_data_error_result(message="Chat not found!")
        name = req.get("name")
        if not isinstance(name, str) or not name.strip():
            # 兼容只传问题的调用方：用首条用户消息推断标题。
            name = req.get("question")
            if not isinstance(name, str):
                name = ""
            if not name.strip() and isinstance(req.get("messages"), list):
                for m in req["messages"]:
                    if isinstance(m, dict) and m.get("role") == "user" and isinstance(m.get("content"), str):
                        name = m["content"]
                        break
        if not isinstance(name, str) or not name.strip():
            return get_data_error_result(message="`name` can not be empty")
        name = _derive_session_name(name, default="")[:255]
        conv = {
            "id": get_uuid(),
            "dialog_id": chat_id,
            "name": name,
            "message": [{"role": "assistant", "content": dia.prompt_config.get("prologue", "")}],
            "user_id": current_user.id,
            "reference": [],
        }
        ConversationService.save(**conv)
        ok, conv_obj = ConversationService.get_by_id(conv["id"])
        if not ok:
            return get_data_error_result(message="Fail to create a session!")
        return get_json_result(data=_build_session_response(conv_obj.to_dict()))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions", methods=["GET"])  # noqa: F821
@login_required
async def list_sessions(chat_id):
    """列出指定聊天的会话会话
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该聊天的会话会话
    4. 构建标准化响应
    """
    try:
        if not await _ensure_owned_chat(chat_id):
            return get_json_result(
                data=False,
                message="no authorization",
                code=RetCode.AUTHENTICATION_ERROR,
            )
        # 无效或负数的分页值会回退到默认值，而不是泄露内部转换/SQL错误。
        page_number = validate_rest_api_page(request.args.get("page", DEFAULT_PAGE))
        items_per_page = validate_rest_api_page_size(request.args.get("page_size", DEFAULT_PAGE_SIZE))
        orderby = request.args.get("orderby", "create_time")
        if orderby not in ("create_time", "update_time", "name"):
            return get_json_result(code=RetCode.ARGUMENT_ERROR, message=f"invalid orderby field: {orderby}")
        desc = request.args.get("desc", "true").lower() != "false"
        session_id = request.args.get("id")
        name = request.args.get("name")
        user_id = request.args.get("user_id")
        convs = ConversationService.get_list(chat_id, page_number, items_per_page, orderby, desc, session_id, name, user_id)
        if items_per_page == 0:
            convs = []
        return get_json_result(data=[_build_session_response(c) for c in convs])
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions/<session_id>", methods=["GET"])  # noqa: F821
@login_required
async def get_session(chat_id, session_id):
    """获取指定会话会话
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该会话会话
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        ok, conv = await thread_pool_exec(ConversationService.get_by_id, session_id)
        if not ok:
            return get_data_error_result(message="Session not found!")
        if conv.dialog_id != chat_id:
            return get_data_error_result(message="Session does not belong to this chat!")
        dialog = await _ensure_owned_chat(chat_id)
        avatar = dialog[0].icon if dialog else ""
        for ref in conv.reference:
            if isinstance(ref, list):
                continue
            ref["chunks"] = chunks_format(ref)
        result = _build_session_response(conv.to_dict())
        result["avatar"] = avatar
        return get_json_result(data=result)
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions/<session_id>", methods=["PATCH"])  # noqa: F821
@login_required
async def update_session(chat_id, session_id):
    """更新指定会话会话
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该会话会话
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        req = await get_request_json()
        if not ConversationService.query(id=session_id, dialog_id=chat_id):
            return get_data_error_result(message="Session not found!")
        if "message" in req or "messages" in req:
            return get_data_error_result(message="`messages` cannot be changed")
        if "reference" in req:
            return get_data_error_result(message="`reference` cannot be changed")
        name = req.get("name")
        if name is not None:
            if not isinstance(name, str) or not name.strip():
                return get_data_error_result(message="`name` can not be empty")
            req["name"] = name.strip()[:255]
        update_fields = {k: v for k, v in req.items() if k not in {"id", "dialog_id", "chat_id", "user_id"}}
        if not ConversationService.update_by_id(session_id, update_fields):
            return get_data_error_result(message="Session not found!")
        ok, conv = ConversationService.get_by_id(session_id)
        if not ok:
            return get_data_error_result(message="Fail to update a session!")
        return get_json_result(data=_build_session_response(conv.to_dict()))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions", methods=["DELETE"])  # noqa: F821
@login_required
async def delete_sessions(chat_id):
    """删除指定会话会话
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该会话会话
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        try:
            req = await get_request_json()
        except BadRequest:
            return get_json_result(code=RetCode.ARGUMENT_ERROR, message="Malformed JSON syntax: Missing commas/brackets or invalid encoding")
        if not req:
            return get_json_result(data={})

        session_ids = req.get("ids")
        if not session_ids:
            if req.get("delete_all") is True:
                session_ids = [conv.id for conv in ConversationService.query(dialog_id=chat_id)]
                if not session_ids:
                    return get_json_result(data={})
            else:
                return get_json_result(data={})
        unique_ids, duplicate_messages = check_duplicate_ids(session_ids, "session")
        errors = []
        success_count = 0
        for sid in unique_ids:
            if not ConversationService.query(id=sid, dialog_id=chat_id):
                errors.append(f"The chat doesn't own the session {sid}")
                continue
            ok, conv = ConversationService.get_by_id(sid)
            if ok:
                for msg in conv.message or []:
                    for file in msg.get("files") or []:
                        file_id = file.get("id")
                        if not file_id:
                            continue
                        try:
                            settings.STORAGE_IMPL.rm(f"{current_user.id}-downloads", file_id)
                        except Exception:
                            logging.warning("Failed to delete chat upload blob %s/%s", current_user.id, file_id)
            ConversationService.delete_by_id(sid)
            success_count += 1
        all_errors = errors + duplicate_messages
        if all_errors:
            if success_count > 0:
                return get_json_result(
                    data={"success_count": success_count, "errors": all_errors},
                    message=f"Partially deleted {success_count} sessions with {len(all_errors)} errors",
                )
            return get_data_error_result(message="; ".join(all_errors))
        return get_json_result(data=True)
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions/<session_id>/messages/<msg_id>", methods=["DELETE"])  # noqa: F821
@login_required
async def delete_session_message(chat_id, session_id, msg_id):
    """删除指定会话会话（消息）
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该会话会话
    4. 构建标准化响应
    """
    if not await _ensure_owned_chat(chat_id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        ok, conv = ConversationService.get_by_id(session_id)
        if not ok or conv.dialog_id != chat_id:
            return get_data_error_result(message="Session not found!")
        conv = conv.to_dict()
        for i, msg in enumerate(conv["message"]):
            if msg_id != msg.get("id", ""):
                continue
            assert conv["message"][i + 1]["id"] == msg_id
            conv["message"].pop(i)
            conv["message"].pop(i)
            ref_index = (i - 1) // 2
            conv["reference"].pop(ref_index)
            break
        ConversationService.update_by_id(conv["id"], conv)
        return get_json_result(data=_build_session_response(conv))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chats/<chat_id>/sessions/<session_id>/messages/<msg_id>/feedback", methods=["PUT"])  # noqa: F821
@login_required
async def update_message_feedback(chat_id, session_id, msg_id):
    """更新指定会话会话（消息）反馈 用于评分
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 调用 ConversationService 获取该会话会话
    4. 构建标准化响应
    """
    owned = await _ensure_owned_chat(chat_id)
    if not owned:
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)
    try:
        req = await get_request_json()
        ok, conv = ConversationService.get_by_id(session_id)
        if not ok or conv.dialog_id != chat_id:
            return get_data_error_result(message="Session not found!")
        thumb_raw = req.get("thumbup")
        if not isinstance(thumb_raw, bool):
            return get_data_error_result(message="thumbup must be a boolean")
        feedback = req.get("feedback", "")
        conv_dict = conv.to_dict()
        message_index = None
        apply_chunk_feedback = False
        prior_thumb = None
        for i, msg in enumerate(conv_dict["message"]):
            if msg_id == msg.get("id", "") and msg.get("role", "") == "assistant":
                prior_thumb = msg.get("thumbup")
                if thumb_raw is True:
                    msg["thumbup"] = True
                    msg.pop("feedback", None)
                    apply_chunk_feedback = prior_thumb is not True
                else:
                    msg["thumbup"] = False
                    if feedback:
                        msg["feedback"] = feedback
                    apply_chunk_feedback = prior_thumb is not False
                message_index = i
                break

        if message_index is not None and apply_chunk_feedback:
            try:
                ref_index = (message_index - 1) // 2
                if 0 <= ref_index < len(conv_dict.get("reference", [])):
                    reference = conv_dict["reference"][ref_index]
                    if reference:
                        if isinstance(prior_thumb, bool) and prior_thumb != thumb_raw:
                            await thread_pool_exec(
                                ChunkFeedbackService.apply_feedback,
                                tenant_id=current_user.id,
                                reference=reference,
                                is_positive=not prior_thumb,
                            )
                        feedback_result = await thread_pool_exec(
                            ChunkFeedbackService.apply_feedback,
                            tenant_id=current_user.id,
                            reference=reference,
                            is_positive=thumb_raw is True,
                        )
                        logging.debug(
                            "Chunk feedback applied: %s succeeded, %s failed",
                            feedback_result["success_count"],
                            feedback_result["fail_count"],
                        )
            except Exception as e:
                logging.warning("Failed to apply chunk feedback: %s", e)

        if message_index is not None:
            # Score only the turn that was just rated; older messages may
            # predate trace ids and are silently skipped.
            scored_msg = conv_dict["message"][message_index] or {}
            if scored_msg.get("trace_id"):
                try:
                    await thread_pool_exec(
                        _report_feedback_score,
                        tenant_id=current_user.id,
                        trace_id=scored_msg["trace_id"],
                        thumbup=thumb_raw,
                        comment=feedback,
                    )
                except Exception as e:
                    logging.warning("Failed to report Langfuse feedback score: %s", e)

        await thread_pool_exec(ConversationService.update_by_id, conv_dict["id"], conv_dict)
        return get_json_result(data=_build_session_response(conv_dict))
    except Exception as ex:
        return server_error_response(ex)


@manager.route("/chat/audio/speech", methods=["POST"])  # noqa: F821
@login_required
async def tts():
    """
    将文本转为语音
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取默认TTS模型
    4. 调用TTS模型进行语音合成
    5. 构建响应
    """

    req = await get_request_json()
    text = req["text"]

    try:
        default_tts_model_config = get_tenant_default_model_by_type(current_user.id, LLMType.TTS)
    except Exception as e:
        return get_data_error_result(message=str(e))

    tts_mdl = LLMBundle(current_user.id, default_tts_model_config)

    def stream_audio():
        try:
            for txt in re.split(r"[，。/《》？；：！\n\r:;]+", text):
                for chunk in tts_mdl.tts(txt):
                    yield chunk
        except Exception as e:
            yield ("data:" + json.dumps({"code": 500, "message": str(e), "data": {"answer": "**ERROR**: " + str(e)}}, ensure_ascii=False)).encode("utf-8")

    resp = Response(stream_audio(), mimetype="audio/mpeg")
    resp.headers.add_header("Cache-Control", "no-cache")
    resp.headers.add_header("Connection", "keep-alive")
    resp.headers.add_header("X-Accel-Buffering", "no")
    return resp


@manager.route("/chat/audio/transcription", methods=["POST"])  # noqa: F821
@login_required
async def transcription():
    """
    将语音转为文本
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取默认ASR模型
    4. 调用ASR模型进行语音识别
    5. 构建响应
    """
    req = await request.form
    stream_mode = req.get("stream", "false").lower() == "true"
    files = await request.files
    if "file" not in files:
        return get_data_error_result(message="Missing 'file' in multipart form-data")

    uploaded = files["file"]

    ALLOWED_EXTS = {
        ".wav",
        ".mp3",
        ".m4a",
        ".aac",
        ".flac",
        ".ogg",
        ".webm",
        ".opus",
        ".wma",
    }

    filename = uploaded.filename or ""
    suffix = os.path.splitext(filename)[-1].lower()
    if suffix not in ALLOWED_EXTS:
        return get_data_error_result(message=f"Unsupported audio format: {suffix}. Allowed: {', '.join(sorted(ALLOWED_EXTS))}")

    fd, temp_audio_path = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    await uploaded.save(temp_audio_path)
    # 获取默认ASR模型
    try:
        default_asr_model_config = get_tenant_default_model_by_type(current_user.id, LLMType.ASR)
    except Exception as e:
        return get_data_error_result(message=str(e))
    # 调用ASR模型进行语音识别
    asr_mdl = LLMBundle(current_user.id, default_asr_model_config)
    if not stream_mode:
        text = asr_mdl.transcription(temp_audio_path)
        try:
            os.remove(temp_audio_path)
        except Exception as e:
            logging.error(f"Failed to remove temp audio file: {str(e)}")
        return get_json_result(data={"text": text})

    async def event_stream():
        try:
            for evt in asr_mdl.stream_transcription(temp_audio_path):
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"
        except Exception as e:
            err = {"event": "error", "text": str(e)}
            yield f"data: {json.dumps(err, ensure_ascii=False)}\n\n"
        finally:
            try:
                os.remove(temp_audio_path)
            except Exception as e:
                logging.error(f"Failed to remove temp audio file: {str(e)}")

    return Response(event_stream(), content_type="text/event-stream")


@manager.route("/chat/mindmap", methods=["POST"])  # noqa: F821
@login_required
@validate_request("question", "kb_ids")
async def mindmap():
    """
    获取思维导图
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取默认Mindmap模型
    4. 调用Mindmap模型进行思维导图生成
    5. 构建响应
    """
    req = await get_request_json()
    search_id = req.get("search_id", "")
    search_app = SearchService.get_detail(search_id) if search_id else {}
    search_config = search_app.get("search_config", {}) if search_app else {}
    kb_ids = search_config.get("kb_ids", [])
    kb_ids.extend(req["kb_ids"])
    kb_ids = list(set(kb_ids))

    mind_map = await gen_mindmap(req["question"], kb_ids, search_app.get("tenant_id", current_user.id), search_config)
    if "error" in mind_map:
        return server_error_response(Exception(mind_map["error"]))
    return get_json_result(data=mind_map)


@manager.route("/chat/recommendation", methods=["POST"])  # noqa: F821
@login_required
@validate_request("question")
async def recommendation():
    """
    获取推荐问题
    1. 获取当前用户所有租户
    2. 遍历租户，判断当前用户是否有权限访问该聊天
    3. 获取默认Chat模型
    4. 调用Chat模型进行推荐问题生成
    5. 构建响应
    """
    req = await get_request_json()

    search_id = req.get("search_id", "")
    search_config = {}
    if search_id:
        if search_app := SearchService.get_detail(search_id):
            search_config = search_app.get("search_config", {})

    question = req["question"]

    chat_id = search_config.get("chat_id", "")
    if chat_id:
        chat_model_config = resolve_model_config(current_user.id, LLMType.CHAT, chat_id)
    else:
        chat_model_config = get_tenant_default_model_by_type(current_user.id, LLMType.CHAT)
    chat_mdl = LLMBundle(current_user.id, chat_model_config)

    gen_conf = resolve_llm_setting(search_config.get("llm_setting"))
    if "parameter" in gen_conf:
        del gen_conf["parameter"]
    prompt = load_prompt("related_question")
    ans = await chat_mdl.async_chat(
        prompt,
        [
            {
                "role": "user",
                "content": f"\nKeywords: {question}\nRelated search terms:\n    ",
            }
        ],
        gen_conf,
    )
    return get_json_result(data=[re.sub(r"^[0-9]\. ", "", a) for a in ans.split("\n") if re.match(r"^[0-9]\. ", a)])


async def _recall_native_memories(memory_ids: list[str], query: str, user_id: str, session_id: str = "") -> str:
    """从用户在对话中挂载的原生记忆库（RAGFlow Memory）检索相关历史记忆。"""
    if not memory_ids or not (query or "").strip():
        return ""
    try:
        from api.apps.services import memory_api_service

        filter_dict = {"memory_id": memory_ids, "agent_id": "", "session_id": "", "user_id": ""}
        params = {
            "query": query,
            "similarity_threshold": 0.2,
            "keywords_similarity_weight": 0.7,
            "top_n": 5,
        }
        res = await memory_api_service.search_message(filter_dict, params)
        items = []
        if isinstance(res, list):
            items = res
        elif isinstance(res, dict):
            items = res.get("message_list") or res.get("messages") or res.get("chunks") or []
        lines: list[str] = []
        for item in items[:5]:
            if not isinstance(item, dict):
                continue
            text = (item.get("content") or item.get("content_with_weight") or "").strip()
            if text:
                lines.append(f"- {text}")
        if not lines:
            return ""
        return "Relevant long-term memories from bound memory banks:\n" + "\n".join(lines)
    except Exception as ex:
        logging.warning("native memory recall failed (ignored): %s", ex)
        return ""


def _schedule_save_native_memories(
    memory_ids: list[str],
    user_id: str,
    agent_id: str,
    session_id: str,
    user_input: str,
    assistant_text: str,
) -> None:
    """异步将本轮对话写入挂载的原生记忆库（fire-and-forget，不阻塞也不污染对话流）。"""
    if not memory_ids or not (assistant_text or "").strip() or not (user_input or "").strip():
        return

    async def _run():
        try:
            from api.db.joint_services.memory_message_service import queue_save_to_memory_task

            message_dict = {
                "user_id": user_id or "",
                "agent_id": agent_id or "",
                "session_id": session_id or "",
                "user_input": user_input,
                "agent_response": assistant_text,
            }
            await queue_save_to_memory_task(memory_ids, message_dict)
        except Exception as ex:
            logging.warning("native memory save failed (ignored): %s", ex)

    try:
        import asyncio

        asyncio.create_task(_run())
    except Exception as ex:
        logging.warning("schedule native memory save failed (ignored): %s", ex)


def _normalize_canvas_reference(ref: dict) -> dict:
    """将 Agent Canvas 返回的 reference（chunks/doc_aggs 可能是 dict 或 list）统一为 Chat 格式。"""
    if not isinstance(ref, dict):
        return {"chunks": [], "doc_aggs": []}
    raw_chunks = ref.get("chunks")
    if isinstance(raw_chunks, dict):
        chunks = [v for _, v in sorted(raw_chunks.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 0)]
    elif isinstance(raw_chunks, list):
        chunks = list(raw_chunks)
    else:
        chunks = []

    raw_docs = ref.get("doc_aggs")
    if isinstance(raw_docs, dict):
        doc_aggs = list(raw_docs.values())
    elif isinstance(raw_docs, list):
        doc_aggs = list(raw_docs)
    else:
        doc_aggs = []
    return {"chunks": chunks, "doc_aggs": doc_aggs}


async def _stream_agent_as_chat(dia, agent_id: str, query: str, files: list, user_id: str, session_id: str):
    """以标准 Chat SSE chunk 协议执行绑定的 Agent Canvas，使对话页无缝复用思考卡、引用与历史持久化。"""
    from agent.canvas import Canvas
    from api.db.services.canvas_service import UserCanvasService

    if not await thread_pool_exec(UserCanvasService.accessible, agent_id, dia.tenant_id):
        yield {"answer": "**ERROR**: 无权限访问所绑定的智能体（Agent）。", "reference": {}, "final": True}
        return

    ok, cvs = await thread_pool_exec(UserCanvasService.get_by_id, agent_id)
    if not ok or not cvs:
        yield {"answer": "**ERROR**: 所绑定的智能体（Agent）不存在或已被删除。", "reference": {}, "final": True}
        return

    dsl = cvs.dsl
    dsl_str = dsl if isinstance(dsl, str) else json.dumps(dsl, ensure_ascii=False)
    canvas = Canvas(
        dsl_str,
        str(dia.tenant_id),
        task_id=session_id or get_uuid(),
        canvas_id=agent_id,
        conversation_id=session_id or "",
    )

    accumulated_ref: dict = {}
    has_content = False

    async for evt in canvas.run(query=query or "", files=files or [], user_id=str(user_id or dia.tenant_id)):
        event_type = evt.get("event")
        data = evt.get("data") if isinstance(evt.get("data"), dict) else {}
        if data.get("reference"):
            ref_part = data["reference"]
            if isinstance(ref_part, dict):
                accumulated_ref.update(ref_part)

        if event_type == "message":
            if data.get("start_to_think"):
                yield {"answer": "", "reference": {}, "start_to_think": True, "final": False}
            if data.get("end_to_think"):
                yield {"answer": "", "reference": {}, "end_to_think": True, "final": False}
            delta = data.get("content") or ""
            if delta:
                has_content = True
                yield {
                    "answer": delta,
                    "reference": {},
                    "audio_binary": data.get("audio_binary"),
                    "final": False,
                }
        elif event_type == "workflow_finished":
            outputs = data.get("outputs") if isinstance(data.get("outputs"), dict) else {}
            if not has_content:
                fallback = outputs.get("content") or outputs.get("answer") or ""
                if isinstance(fallback, str) and fallback.strip():
                    has_content = True
                    yield {"answer": fallback, "reference": {}, "final": False}

    normalized_ref = _normalize_canvas_reference(accumulated_ref)
    yield {
        "answer": "" if has_content else "（智能体已完成执行，未返回文本内容）",
        "reference": normalized_ref,
        "final": True,
    }


@manager.route("/chat/completions", methods=["POST"])  # noqa: F821
@login_required
async def session_completion(chat_id_in_arg=""):
    """处理聊天补全请求（流式或非流式），限定于已认证用户
    1. 鉴权（当前用户）
    2. 解析并标准化 messages
    3. 解析控制参数（历史、存储、流式）
    4. 校验 chat_id + session_id 归属
    5. 加载或创建 Dialog / Session
    6. 合并 / 裁剪历史消息（滑动窗口）
    7. 确定 LLM 配置（指定 / 默认）
    8. 调用 rag_agent（RAG 核心）
    9. 流式 or 非流式返回
    10. 持久化会话
    """
    req = await get_request_json()
    # The ERP gateway forwards its audit trace id so both sides share one id.
    trace_id = normalize_trace_id(req.pop("trace_id", "") or req.pop("traceId", ""))
    # The data hub decides per question whether to answer from documents or from
    # governed metrics. It needs the caller's ERP scope: without space_ids a
    # restricted metric is denied (correctly) and the answer falls back to the
    # corpus, so the gateway should always forward them.
    space_ids = req.pop("space_ids", None) or req.pop("spaceIds", None)
    if isinstance(space_ids, str):
        space_ids = space_ids.split(",")
    req["space_ids"] = [str(item).strip() for item in (space_ids or []) if str(item).strip()][:200]
    if not req.get("user_id"):
        req["user_id"] = current_user.id
    normalized, error = _normalize_completion_messages(req)
    if error:
        return error
    request_messages, request_msg = normalized
    pass_all_history_messages = _get_bool_request_flag(req, "pass_all_history_messages", "pass_all_history", default=False)
    store_history_messages = _get_bool_request_flag(req, "store_history_messages", "store_history", default=True)
    if not store_history_messages and not pass_all_history_messages:
        return get_data_error_result(message="`pass_all_history_messages` must be true when `store_history_messages` is false.")
    msg = request_msg
    message_id = request_msg[-1].get("id")
    chat_id = req.pop("chat_id", "") or ""
    chat_id = chat_id or chat_id_in_arg
    session_id = req.pop("session_id", "") or req.pop("conversation_id", "") or ""
    chat_model_id = req.pop("llm_id", "")

    chat_model_config = pop_generation_config(req)

    try:
        conv = None
        if session_id and not chat_id:
            return get_data_error_result(message="`chat_id` is required when `session_id` is provided.")

        if chat_id:
            if not await _ensure_owned_chat(chat_id):
                return get_json_result(
                    data=False,
                    message="no authorization",
                    code=RetCode.AUTHENTICATION_ERROR,
                )
            e, dia = await thread_pool_exec(DialogService.get_by_id, chat_id)
            if not e:
                return get_data_error_result(message="Chat not found!")
            if session_id:
                e, conv = await thread_pool_exec(ConversationService.get_by_id, session_id)
                if not e:
                    return get_data_error_result(message="Session not found!")
                if conv.dialog_id != chat_id:
                    return get_data_error_result(message="Session does not belong to this chat!")
            else:
                conv = await _create_session_for_completion(
                    chat_id,
                    dia,
                    current_user.id,
                    save_session=store_history_messages,
                    name=_derive_session_name(request_msg[-1].get("content")),
                )
                session_id = conv.id

            if pass_all_history_messages:
                conv.message = deepcopy(request_messages)
                msg = request_msg
            else:
                if not conv.message:
                    conv.message = []
                conv.message.append(deepcopy(request_msg[-1]))
                msg = []
                for m in conv.message:
                    if m["role"] == "system":
                        continue
                    if m["role"] == "assistant" and not msg:
                        continue
                    msg.append(m)
        else:
            dia = _build_default_completion_dialog()

        req.pop("messages", None)
        req.pop("question", None)
        if trace_id:
            req["trace_id"] = trace_id

        prompt_cfg = getattr(dia, "prompt_config", None) or {}
        chat_engine = str(prompt_cfg.get("chat_engine") or "llm").strip().lower()
        bound_agent_id = str(prompt_cfg.get("agent_id") or "").strip()
        use_bound_agent = chat_engine == "agent" and bool(bound_agent_id)
        native_memory_ids = [str(m).strip() for m in (prompt_cfg.get("memory_ids") or []) if str(m).strip()]

        memory_router = get_memory_router()
        memory_mode = memory_router.resolve_mode(explicit=req.pop("memory_mode", ""), dialog=dia)
        memory_namespace = memory_router.namespace_for(mode=memory_mode, dialog=dia, user_id=current_user.id)
        memory_user_text = (request_msg[-1].get("content") or "") if request_msg else ""
        if not isinstance(memory_user_text, str):
            memory_user_text = json.dumps(memory_user_text, ensure_ascii=False)
        last_user_files = (request_msg[-1].get("files") or []) if request_msg else []

        memory_context = ""
        if memory_mode != MODE_OFF and store_history_messages and memory_user_text and not use_bound_agent:
            memory_context = await memory_router.context_block(
                mode=memory_mode,
                namespace=memory_namespace,
                query=memory_user_text,
                tenant_id=current_user.id,
            )
        if native_memory_ids and memory_mode != MODE_OFF and memory_user_text and not use_bound_agent:
            native_mem_block = await _recall_native_memories(
                native_memory_ids,
                memory_user_text,
                current_user.id,
                session_id,
            )
            if native_mem_block:
                memory_context = f"{memory_context}\n\n{native_mem_block}".strip() if memory_context else native_mem_block
        req["memory_context"] = memory_context

        # The streaming generator runs after Quart tears down the request context,
        # so current_user must be resolved here, while the context is still alive.
        memory_tenant_id = current_user.id

        def _remember_turn(answer_text: str) -> None:
            """Persist the finished turn in the background (fire and forget)."""
            if memory_mode == MODE_OFF or not store_history_messages:
                return
            if not (answer_text or "").strip() or not memory_user_text:
                return
            try:
                memory_router.remember(
                    mode=memory_mode,
                    namespace=memory_namespace,
                    user_text=memory_user_text,
                    assistant_text=answer_text,
                    session_id=session_id,
                    metadata={"chat_id": chat_id, "source": "ragflow", "tenant_id": memory_tenant_id},
                )
            except Exception as mem_ex:
                logging.warning("memory_router.remember failed (ignored): %s", mem_ex)
            if native_memory_ids and not use_bound_agent:
                _schedule_save_native_memories(
                    native_memory_ids,
                    user_id=memory_tenant_id,
                    agent_id=chat_id or "",
                    session_id=session_id or "",
                    user_input=memory_user_text,
                    assistant_text=answer_text,
                )

        if conv is not None:
            if not conv.reference:
                conv.reference = []
            conv.reference = [r for r in conv.reference if r]
            conv.reference.append({"chunks": [], "doc_aggs": []})

        if not use_bound_agent:
            if chat_model_id:
                if not await thread_pool_exec(get_api_key, tenant_id=dia.tenant_id, model_name=chat_model_id):
                    return get_data_error_result(message=f"Cannot use specified model {chat_model_id}.")
                dia.llm_id = chat_model_id
                dia.llm_setting = chat_model_config
            elif not dia.llm_id:
                logging.info("empty chat_model_id in req, use default chat model.")
                _, tenant_info = TenantService.get_by_id(dia.tenant_id)
                if not tenant_info or not tenant_info.llm_id:
                    raise LookupError("No default chat model for tenant.")
                dia.llm_id = tenant_info.llm_id
                merge_generation_config(dia, chat_model_config)

        legacy = _get_bool_request_flag(
            req,
            "legacy",
            default=False,
        )
        stream_mode = req.pop("stream", True)

        def _format_answer(ans):
            """Wrap a raw answer dict with session and chat identifiers."""
            formatted = structure_answer(conv, ans, message_id, session_id)
            if chat_id:
                formatted["chat_id"] = chat_id
            return formatted

        def _answer_generator(is_stream: bool):
            if use_bound_agent:
                return _stream_agent_as_chat(
                    dia,
                    bound_agent_id,
                    memory_user_text,
                    last_user_files,
                    memory_tenant_id,
                    session_id,
                )
            return rag_agent(dia, msg, is_stream, session_id=session_id, **req)

        async def stream():
            """Yield SSE-formatted chunks from the async chat generator."""
            nonlocal dia, msg, req, conv
            turn_answer: list[str] = []
            in_think = False
            try:
                if legacy:
                    #v0.23.0 风格的流式输出：发送累积的回答文本，并根据较新的 start_to_think/end_to_think 事件重建原始的 <think>...</think> 标记。
                    legacy_answer = ""
                    final_answer = None
                    async for ans in _answer_generator(True):
                        ans = _format_answer(ans)
                        if ans.get("final"):
                            final_answer = ans
                            continue
                        if ans.get("start_to_think"):
                            in_think = True
                            legacy_answer += "<think>"
                            legacy_chunk = {**ans, "answer": legacy_answer}
                            legacy_chunk.pop("start_to_think", None)
                            legacy_chunk.pop("end_to_think", None)
                            payload = _sanitize_json_floats({"code": 0, "message": "", "data": legacy_chunk})
                            yield "data:" + json.dumps(payload, ensure_ascii=False) + "\n\n"
                            continue
                        if ans.get("end_to_think"):
                            in_think = False
                            legacy_answer += "</think>"
                            legacy_chunk = {**ans, "answer": legacy_answer}
                            legacy_chunk.pop("start_to_think", None)
                            legacy_chunk.pop("end_to_think", None)
                            payload = _sanitize_json_floats({"code": 0, "message": "", "data": legacy_chunk})
                            yield "data:" + json.dumps(payload, ensure_ascii=False) + "\n\n"
                            continue
                        delta = ans.get("answer") or ""
                        if not delta:
                            continue
                        legacy_answer += delta
                        if not in_think:
                            turn_answer.append(delta)
                        legacy_chunk = {**ans, "answer": legacy_answer}
                        legacy_chunk.pop("start_to_think", None)
                        legacy_chunk.pop("end_to_think", None)
                        payload = _sanitize_json_floats({"code": 0, "message": "", "data": legacy_chunk})
                        yield "data:" + json.dumps(payload, ensure_ascii=False) + "\n\n"
                    if final_answer is not None:
                        final_chunk = {**final_answer, "answer": final_answer.get("answer") or legacy_answer}
                        final_chunk.pop("start_to_think", None)
                        final_chunk.pop("end_to_think", None)
                        payload = _sanitize_json_floats({"code": 0, "message": "", "data": final_chunk})
                        yield "data:" + json.dumps(payload, ensure_ascii=False) + "\n\n"
                else:
                    async for ans in _answer_generator(True):
                        ans = _format_answer(ans)
                        if ans.get("start_to_think"):
                            in_think = True
                        elif ans.get("end_to_think"):
                            in_think = False
                        elif not ans.get("final") and not in_think:
                            turn_answer.append(ans.get("answer") or "")
                        payload = _sanitize_json_floats({"code": 0, "message": "", "data": ans})
                        yield "data:" + json.dumps(payload, ensure_ascii=False) + "\n\n"
                if conv is not None and store_history_messages:
                    _attach_trace_id(conv, trace_id)
                    await thread_pool_exec(ConversationService.update_by_id, conv.id, conv.to_dict())
                _remember_turn("".join(turn_answer))
            except Exception as ex:
                logging.exception(ex)
                yield "data:" + json.dumps({"code": 500, "message": str(ex), "data": {"answer": "**ERROR**: " + str(ex), "reference": []}}, ensure_ascii=False) + "\n\n"
            yield "data:" + json.dumps({"code": 0, "message": "", "data": True}, ensure_ascii=False) + "\n\n"

        if stream_mode:
            resp = Response(stream(), mimetype="text/event-stream")
            resp.headers.add_header("Cache-control", "no-cache")
            resp.headers.add_header("Connection", "keep-alive")
            resp.headers.add_header("X-Accel-Buffering", "no")
            resp.headers.add_header("Content-Type", "text/event-stream; charset=utf-8")
            return resp

        answer = None
        async for ans in _answer_generator(False):
            answer = _format_answer(ans)
            if conv is not None and store_history_messages:
                _attach_trace_id(conv, trace_id)
                await thread_pool_exec(ConversationService.update_by_id, conv.id, conv.to_dict())
            break
        _remember_turn((answer or {}).get("answer") or "")
        return get_json_result(data=_sanitize_json_floats(answer))
    except Exception as ex:
        return server_error_response(ex)
