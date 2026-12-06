import {expect,test} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';

// The public CLI rejects game objectives before any model, browser or journal starts.
test('the production experiment entry rejects level-bound requests',async()=>{
  const root=resolve('.local/tests');await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'experiment-entry-'));
  try{
    const request=join(directory,'request.json');
    const raw=JSON.stringify({prompt:'handwritten request fixture',trial:{room:'unsupported'}});
    await writeFile(request,raw);
    await expect(promisify(execFile)(process.execPath,['--experimental-transform-types','scripts/run-agent.ts',request],{cwd:resolve('.'),windowsHide:true}))
      .rejects.toMatchObject({stderr:expect.stringContaining('不接受关卡目标')});
    expect(await readFile(request,'utf8')).toBe(raw);expect(await readdir(directory)).toEqual(['request.json']);
  }finally{
    if(!resolve(directory).startsWith(root+sep))throw Error('Unexpected test directory');
    await rm(directory,{recursive:true,force:true});
  }
},30000);
