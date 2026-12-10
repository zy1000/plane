import importlib.util
import sys
from pathlib import Path

# bin/project_data_transfer.py 不在包路径里，按路径加载其中的纯函数做单元测试
_BIN = Path(__file__).resolve().parents[4] / "bin" / "project_data_transfer.py"
_spec = importlib.util.spec_from_file_location("project_data_transfer", _BIN)
_mod = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
_spec.loader.exec_module(_mod)
filter_shared_part_junctions = _mod.filter_shared_part_junctions

RELEASE_ID = "00000000-0000-4000-8000-000000000001"
PLAN_ID = "00000000-0000-4000-8000-000000000002"
REPORT_ID = "00000000-0000-4000-8000-000000000003"
PROJECT_ID = "00000000-0000-4000-8000-000000000010"


def test_skip_release_keeps_plan_release_links_for_imported_plans():
    data = {
    "releases": [{"id": RELEASE_ID, "project_id": PROJECT_ID}],
    "test_plan": [{"id": PLAN_ID, "project_id": PROJECT_ID}],
    "plan_releases_relations": [{"testplan_id": PLAN_ID, "release_id": RELEASE_ID}],
  }
  filtered = filter_shared_part_junctions(data, ["发布"], {PROJECT_ID})
  assert filtered["plan_releases_relations"] == data["plan_releases_relations"]


def test_skip_test_plan_drops_only_plan_side_links():
  data = {
    "releases": [{"id": RELEASE_ID, "project_id": PROJECT_ID}],
    "test_plan": [{"id": PLAN_ID, "project_id": PROJECT_ID}],
    "test_report": [{"id": REPORT_ID, "project_id": PROJECT_ID}],
    "plan_releases_relations": [{"testplan_id": PLAN_ID, "release_id": RELEASE_ID}],
    "test_report_plans": [{"testreport_id": REPORT_ID, "testplan_id": PLAN_ID}],
  }
  filtered = filter_shared_part_junctions(data, ["测试计划"], {PROJECT_ID})
  assert filtered["plan_releases_relations"] == []
  assert filtered["test_report_plans"] == []


def test_skip_report_drops_only_report_side_links():
  data = {
    "test_plan": [{"id": PLAN_ID, "project_id": PROJECT_ID}],
    "test_report": [{"id": REPORT_ID, "project_id": PROJECT_ID}],
    "test_report_plans": [{"testreport_id": REPORT_ID, "testplan_id": PLAN_ID}],
  }
  filtered = filter_shared_part_junctions(data, ["测试报告"], {PROJECT_ID})
  assert filtered["test_report_plans"] == []