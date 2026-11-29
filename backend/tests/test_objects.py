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
