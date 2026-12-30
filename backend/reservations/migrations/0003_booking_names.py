from django.db import migrations, models
from django.db.models import OuterRef, Subquery


def copy_catalogue_names(apps, schema_editor):
    # Earlier catalogue names were never recorded. Freeze the last known values.
    db = schema_editor.connection.alias

    def name(model, fk):
        rows = apps.get_model('fleet', model).objects.using(db).filter(pk=OuterRef(fk))
        return Subquery(rows.values('name'))

    apps.get_model('reservations', 'Reservation').objects.using(db).update(
        vessel_name_at_booking=name('Vessel', 'vessel_id'),
        port_name_at_booking=name('Port', 'pickup_port_id'),
    )
    apps.get_model('reservations', 'SelectedService').objects.using(db).update(
        name_at_booking=name('Service', 'service_id'),
    )


class Migration(migrations.Migration):
    dependencies = [('reservations', '0002_reservation_selectedservice')]
    operations = [
        migrations.AddField(
            model_name='reservation', name='withdrawn',
            field=models.BooleanField('povučen zahtjev', default=False),
        ),
        migrations.AddField(
            model_name='reservation', name='vessel_name_at_booking',
            field=models.CharField('naziv plovila pri rezerviranju', max_length=255, default=''),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='reservation', name='port_name_at_booking',
            field=models.CharField('luka pri rezerviranju', max_length=100, default=''),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='selectedservice', name='name_at_booking',
            field=models.CharField('naziv pri rezerviranju', max_length=255, default=''),
            preserve_default=False,
        ),
        migrations.RunPython(copy_catalogue_names, migrations.RunPython.noop),
    ]
