from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('db', '0030_project_rd_project_no'),
    ]

    operations = [
        migrations.AddField(
            model_name='product',
            name='short_name',
            field=models.CharField(blank=True, max_length=255, null=True, verbose_name='产品简称'),
        ),
    ]
