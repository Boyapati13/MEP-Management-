"""Execute in an isolated Odoo shell only. Roll back every fixture."""
from odoo import Command
from odoo.exceptions import AccessError, ValidationError

assert env.cr.dbname == "fh_ui_162"
try:
    engineer = env['res.users'].with_context(no_reset_password=True).create({
        'name':'QA register engineer','login':'qa-reg-engineer',
        'groups_id':[Command.set([env.ref('mep_core.group_SiteEngineer').id])]
    })
    projects = env['project.project'].create([
        dict(name='Assigned',company_id=env.company.id,mep_members=[Command.link(engineer.id)]),
        dict(name='Other',company_id=env.company.id)
    ])
    items=env['mep.project.item']
    samples=items.create([
        dict(name='Assigned',project_id=projects[0].id,kind='inspections'),
        dict(name='Restricted',project_id=projects[0].id,kind='selections'),
        dict(name='Other',project_id=projects[1].id,kind='inspections')
    ])
    actual=items.with_user(engineer).search([('id','in',samples.ids)])
    assert actual.ids==[samples[0].id]
    for vals in ({'kind':'actions'},{'stage':'done'},{'project_id':projects[1].id}):
        try:
            with env.cr.savepoint():
                actual.write(vals)
        except (AccessError,ValidationError):
            continue
        raise AssertionError('Forbidden write accepted')
    actual.write({'outcome':'pass','stage':'done'})
    print('Project membership, commercial isolation, inspection and reassignment checks passed')
finally:
    env.cr.rollback()
