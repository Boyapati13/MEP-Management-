{
    "name": "FieldHub Execution",
    "version": "18.0.1.0.0",
    "category": "Services/Project",
    "author": "FieldHub",
    "license": "LGPL-3",
    "depends": ["mep_core", "mail"],
    "data": [
        "security/ir.model.access.csv",
        "security/rules.xml",
        "views/registers.xml",
        "views/studio.xml",
    ],
    "installable": True,
    "application": False,
    "assets": {"web.assets_backend": ["mep_execution/static/src/*"]},
}
