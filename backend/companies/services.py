from django.db import transaction
from rest_framework import exceptions

from accounts.models import User
from config.api import DomainError
from fleet.models import Vessel
from reservations.domain import ACTIVE_STATUSES
from reservations.models import Reservation
from reservations.services import default_service

from .models import Company

DEACTIVATION_REASON = 'Tvrtka više ne prima rezervacije.'
UNKNOWN_EMAIL_ERROR = 'Nije pronađen aktivan korisnik s tom adresom.'
OTHER_COMPANY_ERROR = 'Korisnik već pripada drugoj tvrtki.'
ADMIN_OWNER_ERROR = 'Administrator ne može biti vlasnik tvrtke.'
ACTIVE_RESERVATIONS_ERROR = (
    'Korisnik ima aktivne rezervacije ili zahtjeve na čekanju i ne može postati vlasnik.'
)


def _locked_company(company_id):
    # Serializes owner changes, activation and deactivation of one company. A full FOR UPDATE
    # also holds back new rows that point to the company, such as a vessel added meanwhile.
    return Company.objects.select_for_update().get(pk=company_id)


@transaction.atomic
def assign_owner(company_id, email, replace, expected_owner_id=None):
    company = _locked_company(company_id)
    user = User.objects.select_for_update().filter(email__iexact=email).first()
    if user is None or not user.is_active:
        raise exceptions.ValidationError({'email': [UNKNOWN_EMAIL_ERROR]})
    if user.role == User.Role.ADMINISTRATOR:
        raise exceptions.ValidationError({'email': [ADMIN_OWNER_ERROR]})
    if user.company_id not in (None, company.pk):
        raise exceptions.ValidationError({'email': [OTHER_COMPANY_ERROR]})

    # An owner can't see or cancel their own reservations (only KORISNIK can).
    if (
        user.role != User.Role.VLASNIK
        and Reservation.objects.filter(customer=user, status__in=ACTIVE_STATUSES).exists()
    ):
        raise exceptions.ValidationError({'email': [ACTIVE_RESERVATIONS_ERROR]})

    owners = list(User.objects.select_for_update().filter(company=company, role=User.Role.VLASNIK))
    current_id = next((owner.pk for owner in owners if owner.is_active), None)
    if replace and (not expected_owner_id or expected_owner_id != current_id):
        raise DomainError('Vlasnik se promijenio. Provjerite novu dodjelu.', 'owner_changed')
    if not replace and current_id is not None:
        raise DomainError('Tvrtka već ima vlasnika.', 'owner_exists', status_code=409)

    # The old owner first: the database allows only one active owner at any moment.
    for owner in (owner for owner in owners if owner.pk != user.pk):
        owner.role = User.Role.KORISNIK
        owner.company = None
        owner.save(update_fields=['role', 'company'])

    user.role = User.Role.VLASNIK
    user.company = company
    user.save(update_fields=['role', 'company'])
    return company


@transaction.atomic
def deactivate_company(admin, company_id, expected_pending_count=None):
    """Return the number of rejected requests; an inactive company is left as it is."""
    company = _locked_company(company_id)
    if not company.is_active:
        return 0
    # Bookings lock the vessel row, so those already running finish first and are then
    # rejected below; later ones wait and see an inactive company.
    list(Vessel.objects.select_for_update().filter(company=company).order_by('pk'))
    company.is_active = False
    company.save(update_fields=['is_active'])
    rejected = default_service().reject_pending_for_company(admin, company.pk, DEACTIVATION_REASON)
    # Raising here rolls back the entire operation, including on_commit notifications.
    if expected_pending_count is not None and rejected != expected_pending_count:
        raise DomainError(
            'Broj zahtjeva se promijenio. Ponovno provjerite tvrtku.', 'pending_changed'
        )
    return rejected


@transaction.atomic
def activate_company(company_id):
    company = _locked_company(company_id)
    if not company.is_active:
        company.is_active = True
        company.save(update_fields=['is_active'])
