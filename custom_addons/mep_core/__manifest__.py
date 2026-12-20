{
    "name": "FieldHub Core",
    "version": "18.0.2.0.0",
    "category": "Services/Project",
    "author": "FieldHub",
    "license": "LGPL-3",
    "depends": ["project", "portal", "web"],
    "data": [
        "security/groups.xml",
        "security/ir.model.access.csv",
        "security/rules.xml",
        "views/brand.xml",
        "views/workspace.xml",
        "views/registers.xml",
    ],
    "assets": {"web.assets_backend": ["mep_core/static/src/brand.js"]},
    "installable": True,
    "application": False,
}
