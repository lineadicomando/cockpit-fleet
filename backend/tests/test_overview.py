"""The overview: what the first page shows, summed from runs, states, their
changes and what the hosts are made of."""

from test_checks import CheckBase, disk

from cockpit_fleet import overview, store  # noqa: F401

DAY = 86400


class OverviewTest(CheckBase):
    def overview(self, **params):
        return self.ok("overview.get", params, role="viewer")

    def test_an_empty_fleet_has_a_window_of_empty_days(self):
        found = self.overview()
        self.assertEqual(len(found["runs"]["days"]), 14)
        self.assertEqual(found["hosts"]["total"], 0)
        self.assertEqual(found["problems"], {"open": 0, "unacknowledged": 0, "to_handle": 0, "acknowledged": 0,
                                             "in_maintenance": 0, "paused": 0, "top": []})
        self.assertEqual(found["checks"], {"states": {"ok": 0, "warning": 0, "critical": 0,
                                                      "unknown": 0, "pending": 0,
                                                      "unreachable": 0}, "hosts": 0})
        self.assertIsNone(found["runs"]["success_rate"])
        self.assertIsNone(found["alerts"]["time_to_recover"])
        self.assertEqual(found["runs"]["queue"],
                         {"pending_approval": 0, "queued": 0, "running": 0})
        # The days begin at midnight where the browser is.
        for offset in (0, 120, -300):
            days = self.overview(days=7, tz_offset=offset)["runs"]["days"]
            self.assertEqual(len(days), 7)
            for day in days:
                self.assertEqual((day["start"] + offset * 60) % DAY, 0)
            self.assertLessEqual(days[-1]["start"], self.clock)
            self.assertGreater(days[-1]["start"] + DAY, self.clock)
        for bad in ({"days": 0}, {"days": 91}, {"tz_offset": 900}, {"days": "7"}):
            self.assertEqual(self.code("overview.get", bad, role="viewer"), "bad_request", bad)

    def test_runs_are_summed_by_day_outcome_template_and_host(self):
        template = self.template()
        self.run_ending(stats={"a": {"ok": 2}, "b": {"ok": 1}}, template=template)
        self.clock += DAY
        self.run_ending(rc=2, stats={"a": {"ok": 1, "failures": 1}, "b": {"ok": 1}},
                        template=template)
        failed = self.run_ending(rc=4, stats={"a": {"unreachable": 1}}, template=template)
        runs = self.overview()["runs"]
        self.assertEqual((runs["successful"], runs["failed"], runs["stopped"]), (1, 2, 0))
        self.assertAlmostEqual(runs["success_rate"], 1 / 3, places=3)
        self.assertEqual([(d["successful"], d["failed"]) for d in runs["days"][-2:]],
                         [(1, 0), (0, 2)])
        self.assertEqual(sum(d["successful"] + d["failed"] for d in runs["days"]), 3)
        self.assertEqual(runs["templates"], [{"id": template["id"], "name": "deploy",
                                              "runs": 3, "failed": 2}])
        # Of how many runs that reached it.
        self.assertEqual(runs["hosts"], [{"name": "a", "failed": 2, "runs": 3}])
        self.assertEqual(runs["recent_failures"][0]["id"], failed["id"])
        # Out of the window, nothing.
        self.clock += 20 * DAY
        runs = self.overview()["runs"]
        self.assertEqual((runs["successful"], runs["failed"], runs["templates"]), (0, 0, []))
        self.assertEqual(self.overview(days=30)["runs"]["failed"], 2)
        # A host named as a count of the outcome is found as a host alone.
        self.run_ending(stats={"a": {"ok": 1}, "b": {"ok": 1}}, template=template)
        self.run_ending(rc=2, stats={"ok": {"failures": 1}, "a": {"ok": 1}}, template=template)
        self.assertEqual(self.overview()["runs"]["hosts"], [{"name": "ok", "failed": 1, "runs": 1}])

    def test_problems_recoveries_and_the_time_to_recover(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(10)}})
        found = self.overview()
        # db01, which no check looks after, is not counted.
        self.assertEqual(found["hosts"]["total"], 2)
        self.assertEqual(found["hosts"]["reachable"], 2)
        self.assertEqual(found["hosts"]["systems"][0], {"name": "Debian 13", "hosts": 2})
        self.assertEqual((found["checks"]["states"]["critical"], found["checks"]["states"]["ok"]), (1, 1))
        self.assertEqual((found["problems"]["open"], found["problems"]["unacknowledged"]), (1, 1))
        [top] = found["problems"]["top"]
        self.assertEqual((top["host"], top["check"], top["state"], top["since"]),
                         ("web01", "disk", "critical", self.clock))
        self.assertEqual(found["alerts"]["days"][-1]["problems"], 1)
        began = self.clock
        # Recovered two hours later, as a hard change.
        self.clock += 2 * 3600
        run_id = self.tick(self.clock + 300)["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(10)}, "web02": {"disk": disk(10)}})
        alerts = self.overview()["alerts"]
        self.assertEqual(alerts["recovered"], 1)
        self.assertEqual(alerts["time_to_recover"], self.clock - began)
        self.assertEqual(sum(d["problems"] for d in alerts["days"]), 1)
        self.assertEqual(sum(d["recoveries"] for d in alerts["days"]), 1)
        self.assertEqual(self.overview()["problems"]["open"], 0)

    def test_a_host_that_cannot_be_reached_is_no_problem_of_its_checks(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(10)}, "web02": {"disk": disk(10)}})
        # Off for the night: its disk is unknown, but no hard problem began.
        run_id = self.tick(self.clock + 3600)["queued"][0]
        self.answer(run_id, {"web01": "unreachable", "web02": {"disk": disk(10)}})
        self.assertEqual(self.states()[("web01", "disk")]["state"], "unknown")
        run_id = self.tick(self.clock + 8 * 3600)["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(10)}, "web02": {"disk": disk(10)}})
        alerts = self.overview()["alerts"]
        self.assertEqual(sum(d["problems"] for d in alerts["days"]), 0)
        self.assertEqual(sum(d["recoveries"] for d in alerts["days"]), 0)
        self.assertIsNone(alerts["time_to_recover"])

    def test_a_problem_begun_before_the_window_is_timed_from_its_start(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(10)}})
        began = self.clock
        run_id = self.tick(self.clock + 10 * DAY)["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(10)}, "web02": {"disk": disk(10)}})
        alerts = self.overview(days=7)["alerts"]
        self.assertEqual(sum(d["problems"] for d in alerts["days"]), 0)
        self.assertEqual(sum(d["recoveries"] for d in alerts["days"]), 1)
        self.assertEqual(alerts["time_to_recover"], self.clock - began)

    def test_acknowledged_problems_go_after_the_others(self):
        inventory = self.inventory()
        check = self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(85)}})
        top = self.overview()["problems"]["top"]
        self.assertEqual([p["host"] for p in top], ["web01", "web02"])
        self.ok("state.ack", {"host_id": top[0]["host_id"], "check_id": check["id"]},
                role="operator")
        problems = self.overview()["problems"]
        self.assertEqual([p["host"] for p in problems["top"]], ["web02", "web01"])
        self.assertEqual((problems["open"], problems["unacknowledged"]), (2, 1))
        self.assertEqual((problems["to_handle"], problems["acknowledged"]), (1, 1))

    def test_open_problems_in_parts_those_to_handle_first(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(99)}})
        hosts = {h["name"]: h["id"] for h in self.ok("host.list")["hosts"]}
        self.ok("maintenance.create", {"inventory_id": inventory["id"], "host_id": hosts["web01"],
                                       "ends_at": int(self.clock + 3600)}, role="operator")
        problems = self.overview()["problems"]
        self.assertEqual([(p["host"], p["in_maintenance"]) for p in problems["top"]],
                         [("web02", False), ("web01", True)])
        self.assertEqual((problems["to_handle"], problems["in_maintenance"], problems["paused"]),
                         (1, 1, 0))
        self.ok("maintenance.create", {"inventory_id": inventory["id"], "host_id": hosts["web02"],
                                       "ends_at": int(self.clock + 3600), "pause_checks": True},
                role="operator")
        problems = self.overview()["problems"]
        self.assertEqual((problems["open"], problems["to_handle"], problems["in_maintenance"],
                          problems["paused"]), (2, 0, 1, 1))
        self.assertTrue([p["paused"] for p in problems["top"] if p["host"] == "web02"][0])

    def test_each_reachability_check_counts_its_hosts_switched_on(self):
        inventory = self.inventory()
        self.check(inventory, "reachability", name="Site")
        self.check(inventory, "reachability", name="Classroom", group="web")
        self.check(inventory, "disk", name="Disks")
        off = self.check(inventory, "reachability", name="Office", group="windows")
        self.ok("check.disable", {"ids": [off["id"]]}, role="operator")
        found = self.overview()["reachability"]
        self.assertEqual([c["name"] for c in found["checks"]], ["Classroom", "Site"])
        self.assertEqual(found["off"], 1)
        site = found["checks"][1]
        self.assertEqual((site["group"], site["inventory"], site["hosts"], site["pending"],
                          site["oldest_at"]), ("all", "lab", 3, 3, None))
        reached = {"reachability": {"state": 0, "summary": "reached"}}
        for run_id in self.tick()["queued"]:
            self.answer(run_id, {"web01": reached, "web02": "unreachable",
                                 "win01": "no python"})
        # The last state counts, not the hard one: off at the first cycle.
        site, = [c for c in self.overview()["reachability"]["checks"] if c["name"] == "Site"]
        self.assertEqual({part: site[part] for part in overview.REACH_PARTS},
                         {"ok": 1, "critical": 0, "unreachable": 1, "warning": 0, "unknown": 1,
                          "pending": 0, "paused": 0})
        self.assertFalse(site["down_is_problem"])
        self.assertEqual(site["oldest_at"], self.clock)
        hosts = {h["name"]: h["id"] for h in self.ok("host.list")["hosts"]}
        self.ok("maintenance.create", {"inventory_id": inventory["id"], "host_id": hosts["web02"],
                                       "ends_at": int(self.clock + 3600), "pause_checks": True},
                role="operator")
        classroom, site = self.overview()["reachability"]["checks"]
        self.assertEqual((classroom["ok"], classroom["unreachable"], classroom["paused"]),
                         (1, 0, 1))
        self.assertEqual((site["unreachable"], site["paused"], site["hosts"]), (0, 1, 3))
        # No other kind of check counts, nor one off.
        self.ok("check.disable", {"ids": [c["id"] for c in (classroom, site)]}, role="operator")
        self.assertEqual(self.overview()["reachability"], {"checks": [], "off": 3})

    def test_a_host_down_counts_as_a_problem_only_where_its_check_says_so(self):
        inventory = self.inventory()
        self.check(inventory, "reachability", name="pcs", group="web", max_attempts=1)
        self.check(inventory, "reachability", name="servers", group="windows", max_attempts=1,
                   params={"down_is_problem": True})
        reached = {"reachability": {"state": 0}}
        for run_id in self.tick()["queued"]:
            self.answer(run_id, {"web01": "unreachable", "web02": reached, "win01": "unreachable"})
        found = self.overview()
        # The server is a problem to handle, in the ring red; the PC grey.
        self.assertEqual((found["problems"]["open"], found["problems"]["to_handle"]), (1, 1))
        self.assertEqual([p["host"] for p in found["problems"]["top"]], ["win01"])
        states = found["checks"]["states"]
        self.assertEqual((states["critical"], states["unreachable"], states["ok"]), (1, 1, 1))
        # Problems by day: the server went down; the PC switched off is none.
        self.assertEqual(sum(day["problems"] for day in found["alerts"]["days"]), 1)
        pcs, servers = found["reachability"]["checks"]
        self.assertEqual((pcs["unreachable"], pcs["critical"], pcs["down_is_problem"]), (1, 0, False))
        self.assertEqual((servers["unreachable"], servers["critical"], servers["down_is_problem"]),
                         (0, 1, True))

    def test_the_ring_counts_hard_states_on_how_many_hosts(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=2)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(10)}})
        # A problem not confirmed yet is still ok in the ring, as in the figure.
        found = self.overview()
        self.assertEqual(found["checks"]["hosts"], 2)
        self.assertEqual((found["checks"]["states"]["ok"], found["checks"]["states"]["critical"]),
                         (2, 0))
        run_id = self.tick(self.clock + 3600)["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(10)}})
        found = self.overview()
        states = found["checks"]["states"]
        self.assertEqual((states["ok"], states["critical"]), (1, 1))
        self.assertEqual(states["critical"] + states["warning"] + states["unknown"],
                         found["problems"]["open"])
        # The counters of the list of hosts are the same.
        self.assertEqual(self.ok("state.list", role="viewer")["counts"], states)

    def test_what_is_due_and_what_the_hosts_lack(self):
        inventory = self.inventory()
        self.check(inventory, group="web")
        host = [h for h in self.ok("host.list")["hosts"] if h["name"] == "web01"][0]
        self.ok("maintenance.create", {"inventory_id": inventory["id"], "host_id": host["id"],
                                       "ends_at": int(self.clock + 3600)}, role="operator")
        conn = self.ctx().conn
        conn.execute("INSERT INTO cmdb_hosts (host_id, updates_at, boot_at) VALUES (?, ?, ?)",
                     (host["id"], self.clock, self.clock - 40 * DAY))
        conn.executemany("INSERT INTO cmdb_updates (host_id, name, security) VALUES (?, ?, ?)",
                         [(host["id"], "openssl", 1), (host["id"], "vim", 0)])
        conn.commit()
        found = self.overview()
        self.assertEqual(found["hosts"]["in_maintenance"], 1)
        self.assertEqual(found["hosts"]["uptime"], {"days": 30, "known": 1, "longer": 1})
        self.assertEqual(found["updates"], {"updates": 2, "security": 1, "hosts": 1,
                                            "security_hosts": 1, "known": 1})
        # Found again in the list its link opens (#/assets?updates=security).
        listed = [h for h in self.ok("cmdb.list", role="viewer")["hosts"] if h["checked"]]
        self.assertEqual(found["updates"]["security"], sum(h["security_updates"] for h in listed))
        self.assertEqual(found["updates"]["security_hosts"],
                         sum(h["security_updates"] > 0 for h in listed))
        [window] = found["upcoming"]["maintenances"]
        self.assertEqual((window["host"], window["inventory"], window["active"]),
                         ("web01", "lab", True))
        self.assertEqual(found["compliance"], {"compliant": 0, "drifted": 0})
        self.assertEqual(found["controller"]["behind"], 0)

    def test_a_problem_of_a_host_gone_unreachable_is_no_longer_open(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(10)}})
        self.assertEqual(self.overview()["problems"]["open"], 1)
        # Switched off: its hard critical is kept, but it is expected.
        run_id = self.tick(self.clock + 3600)["queued"][0]
        self.answer(run_id, {"web01": "unreachable", "web02": {"disk": disk(10)}})
        self.assertEqual(self.states()[("web01", "disk")]["hard_state"], "critical")
        found = self.overview()
        self.assertEqual(found["problems"]["open"], 0)
        self.assertEqual(found["problems"]["top"], [])
        self.assertEqual(found["hosts"]["unreachable"], 1)
        # In grey in the ring, apart from the states.
        self.assertEqual(found["checks"]["states"]["unreachable"], 1)
        self.assertEqual(found["checks"]["states"]["critical"], 0)
        self.assertEqual(self.ok("state.list", {"problems": True}, role="viewer")["states"], [])

    def test_a_check_a_host_could_not_run_is_no_problem_once_it_is_reached_again(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=3)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": "unreachable", "web02": {"disk": disk(10)}})
        state = self.states()[("web01", "disk")]
        self.assertEqual((state["state"], state["hard_state"], state["state_type"]),
                         ("unknown", "ok", "hard"))
        # The cycle of another check reaches it, before this one runs again:
        # what it could not run is neither open nor waiting to be confirmed.
        conn = self.ctx().conn
        conn.execute("UPDATE hosts SET reachable = 1 WHERE name = 'web01'")
        conn.commit()
        self.assertEqual(self.ok("state.list", {"problems": True}, role="viewer")["states"], [])
        self.assertEqual(self.overview()["problems"]["open"], 0)


    def test_hosts_whose_checks_are_all_off_count_nowhere(self):
        inventory = self.inventory()
        check = self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": "unreachable", "web02": {"disk": disk(10)}})
        conn = self.ctx().conn
        web01 = [h for h in self.ok("host.list")["hosts"] if h["name"] == "web01"][0]
        conn.execute("INSERT INTO cmdb_hosts (host_id, updates_at, boot_at) VALUES (?, ?, ?)",
                     (web01["id"], self.clock, self.clock - 40 * DAY))
        conn.execute("INSERT INTO cmdb_updates (host_id, name, security) VALUES (?, 'ssl', 1)",
                     (web01["id"],))
        conn.commit()
        found = self.overview()
        self.assertEqual((found["hosts"]["total"], found["hosts"]["unreachable"]), (2, 1))
        self.assertEqual(found["updates"]["security_hosts"], 1)
        # Switched off for a holiday: neither its hosts nor what they lack count.
        self.ok("check.disable", {"ids": [check["id"]]}, role="operator")
        found = self.overview()
        self.assertEqual((found["hosts"]["total"], found["hosts"]["unreachable"]), (0, 0))
        self.assertEqual(found["hosts"]["systems"], [])
        self.assertEqual(found["hosts"]["uptime"]["known"], 0)
        self.assertEqual((found["updates"]["security_hosts"], found["updates"]["known"]), (0, 0))
        # The lists still have them, told apart.
        self.assertEqual([h["checked"] for h in self.ok("host.list")["hosts"]], [False] * 3)
        self.assertFalse(any(h["checked"] for h in self.ok("cmdb.list", role="viewer")["hosts"]))
        self.assertFalse(self.ok("host.get", {"id": web01["id"]}, role="viewer")["checked"])


class FoundAgainTest(CheckBase):
    """Each figure of the Overview is the total of the list its link opens."""

    def overview(self, **params):
        return self.ok("overview.get", params, role="viewer")

    def total(self, **params):
        return self.ok("run.list", params, role="viewer")["total"]

    def test_open_problems_are_those_of_the_list_of_problems(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=2)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(85)}})
        # Not confirmed yet: listed, not open.
        listed = self.ok("state.list", {"problems": True}, role="viewer")["states"]
        self.assertEqual([(s["host"], s["open_problem"]) for s in listed],
                         [("web01", False), ("web02", False)])
        self.assertEqual(self.overview()["problems"]["open"], 0)
        run_id = self.tick(self.clock + 3600)["queued"][0]
        self.answer(run_id, {"web01": {"disk": disk(99)}, "web02": {"disk": disk(85)}})
        listed = self.ok("state.list", {"problems": True}, role="viewer")["states"]
        self.assertEqual(self.overview()["problems"]["open"],
                         sum(s["open_problem"] for s in listed))
        self.assertEqual(self.overview()["problems"]["open"], 2)

    def test_the_figures_of_hosts_are_those_of_the_hosts_checked(self):
        inventory = self.inventory()
        self.check(inventory, group="web", max_attempts=1)
        run_id = self.tick()["queued"][0]
        self.answer(run_id, {"web01": "unreachable", "web02": {"disk": disk(10)}})
        hosts = self.overview()["hosts"]
        # #/hosts?show=hosts&checks=on, and &reach=unreachable.
        listed = [h for h in self.ok("host.list", role="viewer")["hosts"] if h["checked"]]
        self.assertEqual(hosts["total"], len(listed))
        self.assertEqual(hosts["unreachable"], sum(h["reachable"] is False for h in listed))
        self.assertEqual((hosts["total"], hosts["unreachable"]), (2, 1))

    def test_the_parts_of_a_reachability_check_are_those_of_its_page(self):
        inventory = self.inventory()
        check = self.check(inventory, "reachability", name="Site")
        reached = {"reachability": {"state": 0, "summary": "reached"}}
        for run_id in self.tick()["queued"]:
            self.answer(run_id, {"web01": reached, "web02": "unreachable", "win01": reached})
        hosts = {h["name"]: h["id"] for h in self.ok("host.list")["hosts"]}
        self.ok("maintenance.create", {"inventory_id": inventory["id"], "host_id": hosts["win01"],
                                       "ends_at": int(self.clock + 3600), "pause_checks": True},
                role="operator")
        site, = self.overview()["reachability"]["checks"]
        # #/checks/ID?state=…: a host whose checks are paused under paused alone,
        # one that cannot be reached and may be off under unreachable.
        listed = self.ok("check.get", {"id": check["id"]}, role="viewer")["hosts"]
        facet = ["paused" if h["paused"] else "unreachable" if h["suppressed"]
                 else h["state"] or "pending" for h in listed]
        for part in overview.REACH_PARTS:
            self.assertEqual(site[part], facet.count(part), part)
        self.assertEqual((site["ok"], site["unreachable"], site["paused"]), (1, 1, 1))

    def test_the_figures_of_runs_are_the_totals_of_their_lists(self):
        template = self.template()
        other = self.ok("template.create", {
            "name": "other", "project_id": template["project_id"], "playbook": "site.yml",
            "inventory_id": template["inventory_id"]})
        self.run_ending(stats={"a": {"ok": 2}}, template=template)
        self.run_ending(rc=2, stats={"a": {"failures": 1}, "b": {"ok": 1}}, template=template)
        self.run_ending(rc=4, stats={"b": {"unreachable": 1}}, template=other)
        self.ok("run.start", {"template_id": template["id"]}, role="operator")  # queued
        found = self.overview(days=7)
        runs = found["runs"]
        since = int(found["since"])
        self.assertEqual(runs["created"], self.total(since=since))
        self.assertEqual(runs["created"], 4)
        self.assertEqual(runs["failed"], self.total(since=since, outcome="failed"))
        self.assertEqual(runs["successful"], self.total(since=since, outcome="successful"))
        self.assertEqual(sum(runs["queue"].values()), self.total(outcome="waiting"))
        self.assertEqual(sum(runs["queue"].values()), 1)
        for item in runs["templates"]:
            self.assertEqual(item["failed"], self.total(since=since, outcome="failed",
                                                        template_id=item["id"]))
            self.assertEqual(item["runs"], self.total(since=since, template_id=item["id"])
                             - self.total(since=since, template_id=item["id"],
                                          outcome="waiting"))
        for item in runs["hosts"]:
            self.assertEqual(item["failed"], self.total(since=since, outcome="failed",
                                                        host=item["name"]))
        self.assertEqual(self.total(host="b", outcome="failed"), 1)
        # Before the window, nothing.
        self.assertEqual(self.total(since=int(self.clock) + 1), 0)
        self.assertEqual(self.code("run.list", {"outcome": "lost"}, role="viewer"),
                         "bad_request")
