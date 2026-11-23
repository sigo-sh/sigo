"""Read the user's connected services from scripts on the Sigla cloud computer.

    import sigla
    tools = sigla.list_tools()
    pages = sigla.call("notion__search_pages", {"query": "trading journal"})

Calls go through the computer's network interception to the user's Sigla account
(ADR-0300 §2). Only read tools that this bot may use are available; credentials
never enter the computer. Each call is tied to the running computer__exec command
(SIGLA_EXEC_ID) and stops working when that command ends.
"""

import json
import os
import urllib.error
import urllib.request

__all__ = ["SiglaError", "call", "list_tools"]

_BASE_URL = "http://connectors.sigla.internal"
_EXEC_HEADER = "X-Sigla-Exec-Id"
_TIMEOUT_SEC = 120


class SiglaError(Exception):
    """A connector call that did not return a result: `code` is the error code."""

    def __init__(self, code, message, status=None):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status = status


def _request(method, path, payload=None):
    exec_id = os.environ.get("SIGLA_EXEC_ID", "")
    if exec_id == "":
        raise SiglaError(
            "exec_expired",
            "SIGLA_EXEC_ID is not set: run this from a computer__exec command.",
        )
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        _BASE_URL + path,
        data=data,
        method=method,
        headers={_EXEC_HEADER: exec_id, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=_TIMEOUT_SEC) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            body = json.loads(error.read().decode("utf-8"))
        except ValueError:
            body = {}
        if not isinstance(body, dict):
            body = {}
        raise SiglaError(
            str(body.get("error", "internal")),
            str(body.get("message", f"HTTP {error.code}")),
            error.code,
        ) from None


def list_tools():
    """The read tools this bot may call: name, connector, description, inputSchema, connections."""
    return _request("GET", "/v1/tools")["tools"]


def call(tool, args=None, **kwargs):
    """Call a read tool and return its result (parsed JSON). Raises SiglaError on failure.

    Arguments are the same as the bot's connector tool. When the bot has more than one
    connection for the service, pass `connection="<alias>"`.
    """
    merged = dict(args or {})
    merged.update(kwargs)
    return _request("POST", "/v1/call", {"tool": tool, "args": merged})["result"]
