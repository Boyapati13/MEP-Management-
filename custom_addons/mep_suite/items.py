from odoo import api, fields, models
from odoo.exceptions import ValidationError

KINDS = {
    'work-packages': 'Work package', 'selections': 'Selection and allowance',
    'inspections': 'Inspection', 'field-notes': 'Field note',
    'actions': 'Action', 'decisions': 'Decision',
}


class ProjectItem(models.Model):
    _name = 'mep.project.item'
    _description = 'FieldHub project register item'
    _inherit = ['mep.scoped', 'mail.thread', 'mail.activity.mixin']
    _check_company_auto = True

    kind = fields.Selection(list(KINDS.items()), required=True, index=True, tracking=True)
    stage = fields.Selection([('open','Open'), ('review','Review'), ('done','Done')],
                             default='open', required=True, tracking=True)
    owner_id = fields.Many2one('res.users', default=lambda self: self.env.user,
                               check_company=True, tracking=True)
    location = fields.Char(tracking=True)
    due_date = fields.Date(tracking=True)
    start_date = fields.Date(tracking=True)
    outcome = fields.Selection([('pass','Pass'), ('fail','Fail'), ('recheck','Reinspect')],tracking=True)
    currency_id = fields.Many2one(related='company_id.currency_id')
    allowance = fields.Monetary(tracking=True)
    selected_cost = fields.Monetary(tracking=True)
    photo = fields.Image()

    @api.constrains('start_date','due_date','allowance','selected_cost','outcome','stage','kind')
    def _validate_item(self):
        for row in self:
            if row.start_date and row.due_date and row.start_date > row.due_date:
                raise ValidationError('End date must follow start date.')
            if min(row.allowance,row.selected_cost)<0:
                raise ValidationError('Enter nonnegative costs.')
            if row.kind=='inspections' and row.stage=='done' and not row.outcome:
                raise ValidationError('Record the inspection result before closing.')

    def write(self, vals):
        if 'kind' in vals and any(row.kind!=vals['kind'] for row in self):
            raise ValidationError('Register cannot be reassigned.')
        return super().write(vals)
