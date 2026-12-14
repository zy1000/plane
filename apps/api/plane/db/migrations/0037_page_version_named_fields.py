# Generated for Feishu-style named document versions

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0036_page_is_folder_and_attachment"),
    ]

    operations = [
        migrations.AddField(
            model_name="pageversion",
            name="is_named",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="pageversion",
            name="version_name",
            field=models.CharField(blank=True, default="", max_length=120),
        ),
        migrations.AddField(
            model_name="pageversion",
            name="version_note",
            field=models.TextField(blank=True, default=""),
        ),
    ]
