{
    "name": "FieldHub Commercial",
    "version": "18.0.1.0.0",
    "category": "Services/Project",
    "author": "FieldHub",
    "license": "LGPL-3",
    "depends": ["mep_core", "sale_management", "purchase"],
    "data": [
        "security/ir.model.access.csv",
        "security/rules.xml",
        "views/registers.xml",
        "views/import.xml",
    ],
    "external_dependencies": {"python": ["openpyxl"]},
    "installable": True,
    "application": False,
}
