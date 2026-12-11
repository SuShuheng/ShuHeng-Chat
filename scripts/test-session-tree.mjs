import assert from 'node:assert/strict'
import { buildSessionTree, flattenSessionTree } from '../web/src/components/sider/sessionTree.ts'
const row = (id, parentSessionId) => ({ id, title:id, createdAt:0, updatedAt:0,
  ...(parentSessionId !== undefined ? { branch:{ parentSessionId } } : {}) })
const sample = ['main','a','b','x','orphan','cycle1','cycle2','self','other'].map((id,i) => row(id,
  [undefined,'main','main','a','deleted','cycle2','cycle1','self',undefined][i]))
const asIDs = rows => rows.map(entry => entry.session.id)
let tree = buildSessionTree(sample, ['b','a','other'])
const main = tree.roots.find(entry => entry.id === 'main')
assert.deepEqual(tree.roots.map(row => row.id),['main','orphan','cycle1','self','other'])
assert.deepEqual(asIDs(flattenSessionTree([main],tree.children,new Set())), ['main','b','a','x'])
assert.deepEqual(asIDs(flattenSessionTree([main],tree.children,new Set(['a']))),['main','b','a'])
assert.equal(flattenSessionTree(tree.roots,tree.children,new Set()).length,sample.length)
assert.equal(tree.parent.get('b'),'main')
const chain = Array.from({ length: 15000 }, (_,i) => row('row-'+i,i>0 ? 'row-'+(i-1) : undefined)).reverse()
tree = buildSessionTree(chain,[])
const flat = flattenSessionTree(tree.roots,tree.children,new Set())
assert.equal(flat.length,chain.length)
assert.equal(flat.at(-1).depth,chain.length-1)
console.log('PASS iterative tree, sibling pins, malformed history, collapse and 15,000 nesting levels')
