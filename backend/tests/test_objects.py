"""The names of objects known by their identifier, as the question of the
assistant shows them."""

from test_checks import CheckBase

from cockpit_fleet import objects


class ObjectNamesTest(CheckBase):
    def names(self, ids, role="viewer"):
        return self.ok("object.names", {"ids": ids}, role=role)["names"]

    def test_each_identifier_says_its_kind_and_name(self):
        template = self.template()
        inventory = self.inventory()
        check = self.check(inventory, name="disco")
        host = self.ok("host.list", {"inventory_id": inventory["id"]})["hosts"][0]
        found = self.names([template["id"], template["inventory_id"], template["project_id"],
                            check["id"], host["id"], template["id"]])
        self.assertEqual(found[template["id"]], {"kind": "template", "name": "deploy"})
        self.assertEqual(found[template["inventory_id"]], {"kind": "inventory", "name": "inv"})
        self.assertEqual(found[template["project_id"]]["kind"], "project")
        self.assertEqual(found[check["id"]], {"kind": "check", "name": "disco"})
        self.assertEqual(found[host["id"]], {"kind": "host", "name": host["name"]})
        self.assertEqual(len(found), 5)

    def test_what_names_nothing_is_left_out(self):
        template = self.template()
        self.ok("template.delete", {"id": template["id"]})
        # Deleted, of no kind, not an identifier at all.
        self.assertEqual(self.names([template["id"], "x0123456789ab", "deploy", "t0123"]), {})

    def test_every_letter_names_a_table_with_its_column(self):
        for kind, table, column in objects.KINDS.values():
            self.ctx("viewer").conn.execute(f"SELECT id, {column} FROM {table} LIMIT 0")  # noqa: S608
            self.assertTrue(kind)


class AuditObjectsTest(CheckBase):
    def audit(self, **params):
        return self.ok("audit.list", params)["entries"]

    def test_each_record_names_its_objects_and_is_found_by_them(self):
        template = self.template()
        other = self.ok("template.create", {"name": "other", "project_id": template["project_id"],
                                            "playbook": "site.yml",
                                            "inventory_id": template["inventory_id"]})
        self.ok("template.update", {"id": template["id"], "name": "deploy-2",
                                    "project_id": template["project_id"], "playbook": "site.yml",
                                    "inventory_id": template["inventory_id"]})
        self.ok("template.delete", {"id": other["id"]})
        update = self.audit(command="template.update")[0]
        self.assertEqual([(o["field"], o["kind"], o["name"]) for o in update["objects"]],
                         [("id", "template", "deploy-2"), ("inventory_id", "inventory", "inv"),
                          ("project_id", "project", "site")])
        # Gone: its kind by its letter, no name.
        gone = self.audit(command="template.delete")[0]["objects"]
        self.assertEqual(gone, [{"field": "id", "id": other["id"], "kind": "template", "name": ""}])
        # The history of one object, whichever field named it.
        self.assertEqual([e["command"] for e in self.audit(object=template["id"])], ["template.update"])
        self.assertEqual([e["command"] for e in self.audit(object=template["inventory_id"])],
                         ["template.update", "template.create", "template.create"])
        self.assertEqual(self.audit(object="t000000000000"), [])

    def test_records_are_filtered_by_area_command_user_outcome_and_agent(self):
        self.template()
        self.code("template.delete", {"id": "t000000000000"})
        self.code("audit.list", {}, role="viewer")
        areas = {e["command"] for e in self.audit(command="template")}
        self.assertEqual(areas, {"template.create", "template.delete"})
        self.assertEqual(self.audit(command="templ"), [])
        self.assertEqual([e["command"] for e in self.audit(command="template", outcome="error")],
                         ["template.delete"])
        self.assertEqual([e["command"] for e in self.audit(outcome="denied")], ["audit.list"])
        self.assertTrue(self.audit(user="anna"))
        self.assertEqual(self.audit(user="nobody"), [])
        self.assertEqual(self.audit(agents=True), [])
        for bad in ({"outcome": "maybe"}, {"object": "../x"}, {"agents": "yes"}):
            self.assertEqual(self.code("audit.list", bad), "bad_request", bad)
