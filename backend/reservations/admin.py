from django.contrib import admin

from .models import Reservation, SelectedService


class ReadOnlyAdminMixin:
    """Reservations are changed only through the reservation service (4.6), never in the admin."""

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False  # also for superusers, so status can't be edited here

    def has_delete_permission(self, request, obj=None):
        return False


class SelectedServiceInline(ReadOnlyAdminMixin, admin.TabularInline):
    model = SelectedService
    extra = 0

    def get_queryset(self, request):
        # str(service) includes the company name, so fetch it together with the service
        return super().get_queryset(request).select_related('service__company')


@admin.register(Reservation)
class ReservationAdmin(ReadOnlyAdminMixin, admin.ModelAdmin):
    list_display = ('id', 'vessel', 'customer', 'start_date', 'end_date', 'status', 'total_price')
    list_filter = ('status', 'vessel__company')
    search_fields = ('vessel__name', 'customer__email')
    list_select_related = ('vessel__company', 'customer')
    date_hierarchy = 'start_date'
    inlines = [SelectedServiceInline]
