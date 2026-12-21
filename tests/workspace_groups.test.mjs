import test from 'node:test'
import assert from 'node:assert/strict'
import {groupApps} from '../src/workspace/appGroups.ts'

test('workflow order preserves permitted apps with translated or unknown menu names',()=>{
  const apps=[
    {name:'Settings',xmlid:'base.menu_administration'},
    {name:'Custom',xmlid:'addon.menu'},
    {name:'Inventory',xmlid:'stock.menu_stock_root'},
    {name:'Projet',xmlid:'project.menu_main_pm'}
  ]
  const grouped=groupApps(apps,'')
  assert.deepEqual(grouped.flatMap(g=>g.items),[...apps].reverse())
  assert.deepEqual(groupApps(apps,' warehouse ')[0].items,[apps[2]])
  assert.deepEqual(groupApps(apps,'PROJ')[0].items,[apps[3]])
  assert.deepEqual(groupApps(apps,'Payroll'),[])
  assert.deepEqual(groupApps([],''),[])
})
