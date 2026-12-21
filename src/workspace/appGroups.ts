// Use technical module names so translated menu labels stay in the same section.
const workflows = [
  ['Projects & planning', 'project', 'project_todo', 'hr_timesheet', 'calendar', 'helpdesk_mgmt'],
  ['Customers & sales', 'contacts', 'crm', 'sale', 'sale_management', 'point_of_sale'],
  ['Purchasing & warehouse', 'purchase', 'stock', 'barcode', 'mrp', 'maintenance', 'repair', 'fleet'],
  ['Finance', 'account', 'account_accountant', 'hr_expense', 'analytic'],
  ['People', 'hr', 'hr_recruitment', 'hr_attendance', 'hr_holidays', 'hr_skills'],
  ['Documents & communication', 'documents', 'sign_oca', 'mail', 'mass_mailing', 'website', 'event', 'survey'],
  ['Other apps'],
  ['Administration', 'base', 'base_setup', 'web', 'base_import_module'],
]

export function groupApps<T extends {xmlid:string, name:string}>(apps:T[], query:string) {
  const groups = workflows.map(([title])=>({title,items:[] as T[]}))
  const needle = query.trim().toLocaleLowerCase()
  for (const app of apps) {
    const module = (app.xmlid || '').split('.')[0]
    const section = workflows.findIndex(row=>row.slice(1).includes(module))
    const group = groups[section < 0 ? groups.length - 2 : section]
    if ((group.title+' '+app.name).toLocaleLowerCase().includes(needle)) group.items.push(app)
  }
  for (const {items} of groups) items.sort((a,b)=>a.name.localeCompare(b.name))
  return groups.filter(group=>group.items.length)
}
