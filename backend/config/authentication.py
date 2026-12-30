# Kept apart from config/api.py: DRF imports authentication classes while rest_framework.views
# is still loading, so this module must not import it (circular import).
from rest_framework import authentication


class SessionAuthentication(authentication.SessionAuthentication):
    """Session login that answers 401 instead of 403 when the user is not logged in.

    DRF only returns 401 when the authentication class names a WWW-Authenticate scheme.
    The client can then tell "log in first" (401) from "not allowed" (403).
    """

    def authenticate(self, request):
        result = super().authenticate(request)
        expected = request.headers.get('X-ChartIt-Context')
        if result and expected is not None and not request.path.startswith('/api/auth/'):
            user, _ = result
            # A precondition only. The session remains the sole source of permissions.
            if expected != f'{user.pk}:{user.role}:{user.company_id or "-"}':
                from .api import DomainError

                raise DomainError(
                    'Prijavljeni račun se promijenio. Ponovno otvorite obrazac.',
                    'session_changed',
                )
        return result

    def authenticate_header(self, request):
        return 'Session'
