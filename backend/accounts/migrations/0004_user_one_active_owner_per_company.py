from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0003_user_deactivated_by_admin'),
        ('auth', '0012_alter_user_first_name_max_length'),
        ('companies', '0001_initial'),
    ]

    operations = [
        migrations.AddConstraint(
            model_name='user',
            constraint=models.UniqueConstraint(condition=models.Q(('is_active', True), ('role', 'VLASNIK')), fields=('company',), name='accounts_user_one_active_owner_per_company', violation_error_message='Tvrtka već ima aktivnog vlasnika.'),
        ),
    ]
