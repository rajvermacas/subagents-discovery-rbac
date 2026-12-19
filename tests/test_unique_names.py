from rbac_agents.graphs import _unique_names


def test_duplicate_names_get_distinct_handles():
    dupes = [
        {"name": "hr-helper", "assistant_id": f"01a28e8e-0000-7000-8000-00000000000{i}", "metadata": {"owner": "alice"}}
        for i in range(5)
    ]
    names = [n for n, _ in _unique_names(dupes)]
    assert names[0] == "hr-helper"
    assert len(set(names)) == 5
