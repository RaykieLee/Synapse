from __future__ import annotations


class GatewayHttpError(Exception):
    before_dispatch = False

    def __init__(
        self,
        status_code: int,
        message: str,
        error_type: str = "gateway_error",
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.error_type = error_type


class UpstreamError(Exception):
    def __init__(
        self,
        status_code: int,
        message: str,
        error_type: str,
        retryable: bool,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.error_type = error_type
        self.retryable = retryable


class RedactionFailedError(RuntimeError):
    """Raised when privacy masking fails under fail-closed mode."""
