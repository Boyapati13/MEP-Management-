"""Run once in the Odoo shell on a fresh database before exposing the service."""

import os

admin = env.ref("base.user_admin")
secret = os.environ["ORBIT_ADMIN_PASSWORD"]
login = os.environ["ORBIT_ADMIN_LOGIN"]
if len(secret) < 16 or not login.strip():
    raise ValueError("Provide an administrator login and a password of 16+ characters")
company = env.ref("base.main_company")
params = env["ir.config_parameter"]
if params.get_param("orbit.initialized"):
    raise ValueError("Already initialized")
if env["account.move"].search_count([]) or env["sale.order"].search_count([]):
    raise ValueError("Only initialize a fresh tenant")
eur = env.ref("base.EUR")
eur.active = True
company.write(
    {
        "name": os.environ["ORBIT_COMPANY"],
        "country_id": env.ref("base.mt").id,
        "currency_id": eur.id,
    }
)
env["account.chart.template"].try_loading("mt", company)
env["product.pricelist"].search([("company_id", "in", [company.id, False])]).write(
    {"currency_id": eur.id}
)
admin.write(
    {
        "groups_id": [(4, env.ref("mep_core.group_Admin").id)],
        "login": login,
        "password": secret,
        "tz": "Europe/Malta",
        "lang": "en_US",
    }
)
if company.chart_template != "mt" or company.currency_id != eur:
    raise ValueError("Company setup failed")
params.set_param("orbit.initialized", "1")
params.set_param("report.url", "http://127.0.0.1:8069")
env.cr.commit()
print("Orbit initialized", company.chart_template, company.currency_id.name)
