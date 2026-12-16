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
"""Error types of the coding agent. Messages are written for the model to read."""


class CodingError(Exception):
    """Base class; ``str(e)`` is returned verbatim to the model."""


class PathRejected(CodingError):
    """G0: path escapes the workspace, is denied, or is otherwise unsafe."""


class FileTooLarge(CodingError):
    pass


class BinaryFile(CodingError):
    pass


class PatchFormatError(CodingError):
    """The patch text is malformed; nothing was applied."""


class MatchError(CodingError):
    """A hunk could not be located (not found or ambiguous)."""


class StaleChange(CodingError):
    """A file changed on disk after the change was generated (HTTP 409 semantics)."""


class ChangeNotFound(CodingError):
    pass


class InvalidTransition(CodingError):
    """The change is not in a state that allows the requested action."""


class CommandRejected(CodingError):
    """RunCommand argv was refused by the command policy."""


class BudgetExceeded(CodingError):
    pass
