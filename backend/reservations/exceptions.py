"""Domain errors of the reservation service (docs 4.9, error format)."""

from rest_framework import exceptions

from config.api import DomainError


class PeriodUnavailable(DomainError):
    """The vessel is reserved or unavailable for at least one day of the period."""

    def __init__(self):
        super().__init__('Plovilo nije dostupno u odabranom terminu.', 'period_unavailable')


class InvalidStatusTransition(DomainError):
    """The action is not allowed in the reservation's current state; nothing is changed."""

    def __init__(self, detail):
        super().__init__(detail, 'invalid_status_transition')


class PriceChanged(DomainError):
    """The total calculated by the server differs from the one the customer reviewed (ADR-04)."""

    def __init__(self, new_total):
        super().__init__(
            'Cijena se promijenila. Provjerite novi iznos.', 'price_changed', new_total=new_total
        )


def invalid(field, message):
    """Return a 400 `invalid` error with the message next to the given request field."""
    return exceptions.ValidationError({field: [message]})
