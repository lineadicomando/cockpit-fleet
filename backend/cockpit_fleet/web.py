"""The web for an agent of the chat: what it may open.

The searches and the pages are the agent's own tools (WebSearch, WebFetch),
which the page of the chat gives it when [chat] web says so. A search runs
at the provider of the model; a page is fetched on the controller, by the
agent, as the user: it connects to loopback and to the local network like
any program, only a certificate it does not trust stopping it. The page of
the chat asks here (chat.web) before each call is let through, so that an
address of the controller or of its network is refused, and what went out
is in the audit trail. A record and a net, not a control: the agent runs as
the user, and the name is resolved again when it connects.
"""

import ipaddress
import re
import socket
import urllib.parse

from .errors import BadRequest, Forbidden

OFF, SEARCH, FULL = MODES = ("off", "search", "full")
# A name of at least two labels, as a host in a URL has it.
DOMAIN_RE = re.compile(r"(?=.{3,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+"
                       r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?")


def _global(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    return (getattr(ip, "ipv4_mapped", None) or ip).is_global


def check_page(url: str) -> str:
    """URL, when it is of a host on the internet: by a name of its own, which
    resolves to public addresses only. A name that does not resolve here is
    let through: the agent may go through a proxy."""
    from .fetch import check_url  # what a download needs is not loaded by config.py

    parts = urllib.parse.urlsplit(check_url(url))
    host = (parts.hostname or "").lower().rstrip(".")
    if not DOMAIN_RE.fullmatch(host):
        raise Forbidden("the assistant may open pages by the name of a site only, not by an"
                        " address or a local name")
    try:
        found = socket.getaddrinfo(host, parts.port or 443, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        return url
    for info in found:
        if not _global(str(info[4][0])):
            raise Forbidden(f"{host} is an address of this controller or of its network: the"
                            " assistant may open pages of the internet only")
    return url


def check_query(text: str) -> str:
    if not text.strip():
        raise BadRequest("the search is empty")
    return text
