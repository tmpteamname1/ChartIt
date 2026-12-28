from django.db import transaction
from rest_framework import exceptions

from accounts.models import User
from config.api import DomainError
from fleet.models import Vessel
from reservations.services import default_service

from .models import Company

DEACTIVATION_REASON = 'Tvrtka više ne prima rezervacije.'
UNKNOWN_EMAIL_ERROR = 'Nema korisnika s tom adresom e-pošte.'
OTHER_COMPANY_ERROR = 'Korisnik već pripada drugoj tvrtki.'
ADMIN_OWNER_ERROR = 'Administrator ne može biti vlasnik tvrtke.'


def _locked_company(company_id):
    # Serializes owner changes, activation and deactivation of one company.
    return Company.objects.select_for_update(no_key=True).get(pk=company_id)


@transaction.atomic
def assign_owner(company_id, email, replace):
    company = _locked_company(company_id)
    user = User.objects.select_for_update().filter(email__iexact=email).first()
    if user is None or not user.is_active:
        raise exceptions.ValidationError({'email': [UNKNOWN_EMAIL_ERROR]})
    if user.role == User.Role.ADMINISTRATOR:
        raise exceptions.ValidationError({'email': [ADMIN_OWNER_ERROR]})
    if user.company_id not in (None, company.pk):
        raise exceptions.ValidationError({'email': [OTHER_COMPANY_ERROR]})

    previous = list(
        User.objects.select_for_update()
        .filter(company=company, role=User.Role.VLASNIK)
        .exclude(pk=user.pk)
    )
    if not replace and any(owner.is_active for owner in previous):
        raise DomainError('Tvrtka već ima vlasnika.', 'owner_exists', status_code=409)

    # The old owner first: the database allows only one active owner at any moment.
    for owner in previous:
        owner.role = User.Role.KORISNIK
        owner.company = None
        owner.save(update_fields=['role', 'company'])
    user.role = User.Role.VLASNIK
    user.company = company
    user.save(update_fields=['role', 'company'])
    return company


@transaction.atomic
def deactivate_company(admin, company_id):
    """Return the number of rejected requests; an inactive company is left as it is."""
    company = _locked_company(company_id)
    if not company.is_active:
        return 0
    # Bookings lock the vessel row, so those already running finish first and are then
    # rejected below; later ones wait and see an inactive company.
    list(Vessel.objects.select_for_update().filter(company=company).order_by('pk'))
    company.is_active = False
    company.save(update_fields=['is_active'])
    return default_service().reject_pending_for_company(admin, company.pk, DEACTIVATION_REASON)


@transaction.atomic
def activate_company(company_id):
    company = _locked_company(company_id)
    if not company.is_active:
        company.is_active = True
        company.save(update_fields=['is_active'])
