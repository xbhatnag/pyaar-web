"""The Pyaar web client. It is plain static files (HTML, ES modules and CSS, no build step), shipped inside this
package so that installing `pyaar-server` brings a working client with it. `pyaar-server` serves it at /app."""

from pathlib import Path

# The version of the Pyaar API this client is written against.
API_VERSION = "0.1.0"  # stays 0.1.0 until the API is released


def static_dir() -> Path:
    """The folder holding index.html and the client's files."""
    return Path(__file__).resolve().parent / "static"
