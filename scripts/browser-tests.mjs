import {spawnSync} from 'node:child_process';
import {resolve,dirname,delimiter} from 'node:path';
import {mkdirSync} from 'node:fs';
const temporary=resolve('.local/browser-tmp');mkdirSync(temporary,{recursive:true});
// The test runner and its npm/Vite subprocesses must use the same Node runtime.
const pathKey=Object.keys(process.env).find(key=>key.toLowerCase()==='path')??'PATH';
// Work around Windows subprocess startup stalls by disabling V8 background tasks.
const runtimeArgs=process.platform==='win32'?['--single-threaded']:[];
const result=spawnSync(process.execPath,[...runtimeArgs,resolve('node_modules/@playwright/test/cli.js'),...process.argv.slice(2)],{
  stdio:'inherit',windowsHide:true,env:{...process.env,[pathKey]:[dirname(process.execPath),process.env[pathKey]].filter(Boolean).join(delimiter),PLAYWRIGHT_BROWSERS_PATH:resolve('.local/browsers'),TEMP:temporary,TMP:temporary,TMPDIR:temporary}
});
process.exitCode=result.status??1;
