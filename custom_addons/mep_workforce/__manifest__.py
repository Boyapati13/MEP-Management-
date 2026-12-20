{
    "name": "FieldHub Workforce",
    "version": "18.0.1.0.0",
    "category": "Services/Project",
    "author": "FieldHub",
    "license": "LGPL-3",
    "depends": ["mep_core", "hr_attendance", "hr_holidays", "account", "analytic"],
    "data": [
        "security/ir.model.access.csv",
        "security/rules.xml",
        "views/registers.xml",
        "report/payslip.xml",
        "views/payroll.xml",
    ],
    "installable": True,
    "application": False,
}
