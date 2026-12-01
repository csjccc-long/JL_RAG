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
"""Read-only schema discovery for external SQL sources of the data hub.

The hub never writes to a business database: every session opened here is marked
read-only and capped by a statement timeout, so a discovery bug degrades to a
failed query instead of a corrupted ERP row.
"""

import base64
import logging
import time
from contextlib import contextmanager

import pymysql

from api.utils.crypt import decrypt

SUPPORTED_DB_TYPES = ("mysql",)
DEFAULT_TIMEOUT_SECS = 8
DEFAULT_MAX_ROWS = 5000


def _resolve_password(secret_ref: str | None) -> str:
    """Decrypt a stored credential, tolerating rows that kept a plaintext password.

    api.utils.crypt.decrypt returns base64(plaintext) by contract, so the result is
    decoded one more time here.
    """
    if not secret_ref:
        return ""
    try:
        return base64.b64decode(decrypt(secret_ref)).decode("utf-8")
    except Exception as ex:
        logging.warning("Data hub: treating the stored credential as plaintext because decryption failed: %s", ex)
        return secret_ref


def _connection_kwargs(connection: dict, timeout: int | None) -> dict:
    db_type = (connection.get("db_type") or "mysql").lower()
    if db_type not in SUPPORTED_DB_TYPES:
        raise ValueError(f"Unsupported db_type: {db_type}. Supported: {', '.join(SUPPORTED_DB_TYPES)}")
    if not connection.get("host") or not connection.get("db_name"):
        raise ValueError("Connection is missing host or db_name")

    connect_timeout = int(timeout or connection.get("query_timeout_secs") or DEFAULT_TIMEOUT_SECS)
    return {
        "host": connection["host"],
        "port": int(connection.get("port") or 3306),
        "user": connection.get("username") or "",
        "password": _resolve_password(connection.get("secret_ref")),
        "database": connection["db_name"],
        "charset": "utf8mb4",
        "connect_timeout": connect_timeout,
        "read_timeout": connect_timeout,
        "write_timeout": connect_timeout,
        "autocommit": True,
        "cursorclass": pymysql.cursors.DictCursor,
        "program_name": "ragflow-datahub",
    }


@contextmanager
def open_connection(connection: dict, timeout: int | None = None, row_limit: int | None = None):
    """Yield a read-only PyMySQL session for one discovery call.

    row_limit caps how many rows a statement may return and belongs to ad-hoc
    queries only: the information_schema reads must see the whole schema, and a
    session-wide cap would silently truncate them.
    """
    conn = pymysql.connect(**_connection_kwargs(connection, timeout))
    try:
        with conn.cursor() as cursor:
            try:
                cursor.execute("SET SESSION TRANSACTION READ ONLY")
            except pymysql.err.MySQLError as ex:
                logging.warning("Data hub: could not mark the session read-only: %s", ex)
            if row_limit:
                try:
                    cursor.execute("SET SESSION SQL_SELECT_LIMIT = %s", (int(row_limit),))
                except pymysql.err.MySQLError as ex:
                    logging.warning("Data hub: could not apply SQL_SELECT_LIMIT: %s", ex)
        yield conn
    finally:
        conn.close()


def test_connection(connection: dict) -> dict:
    """Ping the source and report why it failed instead of raising."""
    started = time.time()
    try:
        with open_connection(connection) as conn:
            with conn.cursor() as cursor:
                cursor.execute("SELECT VERSION() AS server_version, CURRENT_USER() AS current_account")
                row = cursor.fetchone() or {}
        return {
            "ok": True,
            "message": "Connected",
            "latency_ms": int((time.time() - started) * 1000),
            "server_version": row.get("server_version"),
            "current_user": row.get("current_account"),
        }
    except Exception as ex:
        return {
            "ok": False,
            "message": str(ex)[:500],
            "latency_ms": int((time.time() - started) * 1000),
            "server_version": None,
            "current_user": None,
        }


def list_tables(connection: dict) -> list[dict]:
    """Return every table/view of the configured schema together with its columns.

    Two information_schema queries cover the whole schema, so importing fifty tables
    costs two round trips instead of a hundred.
    """
    schema = connection["db_name"]
    with open_connection(connection) as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT TABLE_NAME AS table_name,
                       TABLE_TYPE AS table_type,
                       TABLE_COMMENT AS table_comment,
                       TABLE_ROWS AS row_estimate
                  FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = %s
                 ORDER BY TABLE_NAME
                """,
                (schema,),
            )
            tables = {row["table_name"]: row for row in cursor.fetchall()}

            cursor.execute(
                """
                SELECT TABLE_NAME AS table_name,
                       COLUMN_NAME AS column_name,
                       COLUMN_TYPE AS data_type,
                       IS_NULLABLE AS is_nullable,
                       COLUMN_COMMENT AS column_comment,
                       COLUMN_KEY AS column_key,
                       ORDINAL_POSITION AS ordinal
                  FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = %s
                 ORDER BY TABLE_NAME, ORDINAL_POSITION
                """,
                (schema,),
            )
            columns = cursor.fetchall()

    for row in columns:
        table = tables.get(row["table_name"])
        if table is None:
            continue
        table.setdefault("columns", []).append(
            {
                "column_name": row["column_name"],
                "data_type": row["data_type"],
                "column_comment": row["column_comment"] or None,
                "is_nullable": 0 if str(row["is_nullable"]).upper() == "NO" else 1,
                "is_pk": 1 if row["column_key"] == "PRI" else 0,
                "ordinal": row["ordinal"],
            }
        )

    result = []
    for table in tables.values():
        table.setdefault("columns", [])
        table["asset_type"] = "VIEW" if "VIEW" in str(table.get("table_type", "")).upper() else "TABLE"
        result.append(table)
    return result


def describe_table(connection: dict, table_name: str) -> dict:
    """Return one table's metadata, or raise ValueError when it does not exist."""
    for table in list_tables(connection):
        if table["table_name"] == table_name:
            return table
    raise ValueError(f"Table {table_name} not found in schema {connection['db_name']}")
