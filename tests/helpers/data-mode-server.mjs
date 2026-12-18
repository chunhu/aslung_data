import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as dataModes from '../../lib/data-modes.mjs';
import {FeatureAccessError} from '../../lib/feature-access.mjs';
import * as permissions from '../../lib/permissions.mjs';

const source=readFileSync(new URL('../../lib/data-mode-server.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const load=new Function('require','exports',code);

// These fixtures isolate calibration, ZIP and device scope behavior.
// The live HTTP suite exercises real group membership and mode revocation.
export function dataModeServerFixture(server){
  const exports={};
  const dependencies={
    './data-modes.mjs':dataModes,
    './feature-access.mjs':{FeatureAccessError,dataModeAccess:()=>({modes:dataModes.DATA_MODES.map(mode=>mode.id)})},
    './permissions.mjs':permissions,
    './store.mjs':{getConnection:()=>null},
    './server':server,
  };
  load(name=>dependencies[name],exports);
  return exports;
}
