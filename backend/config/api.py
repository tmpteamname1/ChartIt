"""Project-wide API conventions (docs chapter 4.9), referenced from REST_FRAMEWORK in settings.py."""

from decimal import Decimal

from rest_framework import exceptions, pagination, status
from rest_framework.views import exception_handler as drf_exception_handler

ERROR_FIELDS = frozenset({'detail', 'code', 'errors'})


class DefaultPagination(pagination.PageNumberPagination):
    """Response of every list endpoint: {count, next, previous, results}."""

    page_size = 20
    page_size_query_param = 'page_size'
    max_page_size = 100


class DomainError(exceptions.APIException):
    """A business rule error with a stable code and optional extra fields for the client.

    Each extra field belongs to one code and is listed in docs 4.9, e.g.
    raise DomainError('Cijena se promijenila. Provjerite novi iznos.', 'price_changed',
                      new_total=total)
    """

    status_code = status.HTTP_409_CONFLICT

    # Positional-only, so detail= or code= as an extra field reaches the check below.
    def __init__(self, detail, code, /, status_code=None, **extra):
        reserved = ERROR_FIELDS & extra.keys()
        if reserved:
            raise ValueError(f'Extra error fields may not replace {sorted(reserved)}.')
        super().__init__(detail, code)
        if status_code is not None:
            self.status_code = status_code
        # DRF's JSON encoder turns Decimal into a float; money is always a string (docs 4.6).
        self.extra = {
            key: str(value) if isinstance(value, Decimal) else value for key, value in extra.items()
        }


def exception_handler(exc, context):
    """Return every API error as {"detail": str, "code": str, "errors": {field: [str]} | null}.

    A DomainError adds its extra fields next to these three.
    """
    response = drf_exception_handler(exc, context)
    if response is None:
        # Unexpected exceptions stay a plain 500 without technical details (DEBUG off).
        return None

    if isinstance(exc, exceptions.ValidationError):
        errors = response.data
        if not isinstance(errors, dict):
            # serializers.ValidationError('...') raised outside a field, e.g. in validate().
            errors = {'non_field_errors': errors if isinstance(errors, list) else [errors]}
        response.data = {
            'detail': str(exceptions.ValidationError.default_detail),
            'code': exceptions.ValidationError.default_code,
            'errors': errors,
        }
        return response

    detail = response.data.get('detail') if isinstance(response.data, dict) else None
    response.data = {
        'detail': str(detail or exc),
        'code': getattr(detail, 'code', None) or getattr(exc, 'default_code', 'error'),
        'errors': None,
    }
    for key, value in getattr(exc, 'extra', {}).items():
        # An extra field never replaces one of the three standard fields.
        response.data.setdefault(key, value)
    return response
