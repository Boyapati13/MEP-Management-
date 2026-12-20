/** @odoo-module **/
import { registry } from "@web/core/registry";
import "@web/webclient/user_menu/user_menu_items";
const menu = registry.category("user_menuitems");
for (const item of ["documentation", "support", "odoo_account"]) {
    if (menu.contains(item)) menu.remove(item);
}
registry.category("services").add("fieldhub_brand", {
    dependencies: ["title"],
    start(env, {title}) {
        title.setParts({zopenerp: "FieldHub"});
    }
});
