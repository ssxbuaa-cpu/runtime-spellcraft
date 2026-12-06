import {expect,test} from 'vitest';
import {applyEdits,PatchError,resolveTextEdits,sourceHash,type TextEdit} from '../server/agent/patch.ts';

// Handwritten protocol cases inspired by observed failures; not model responses.
test('one rejection reports every invalid patch without partial identifier suggestions',()=>{
  const source='    vertexColors: false,\n    let px=1,py=2;';
  try{
    resolveTextEdits(source,sourceHash(source),[{oldText:'    var px',newText:'    let px'},{oldText:'    var py',newText:'    let py'}]);
    throw Error('Expected rejection');
  }catch(error){
    expect(error).toBeInstanceOf(PatchError);
    expect((error as PatchError).diagnostics).toMatchObject([
      {pointer:'/patches/0/oldText',code:'not-found',candidates:[{anchor:'suffix',source:{startLine:2}}]},
      {pointer:'/patches/1/oldText',code:'not-found',candidates:[{anchor:'suffix',source:{startLine:2}}]},
    ]);
  }
});

function diagnostic(source:string,edit:TextEdit){
  try{resolveTextEdits(source,sourceHash(source),[edit]);throw Error('Expected a rejected patch');}
  catch(error){expect(error).toBeInstanceOf(PatchError);return (error as PatchError).diagnostics[0]!;}
}

test('unmatched patch comments expose exact source evidence without accepting approximate text',()=>{
  const line='    const edge = smoothstep(inner, outer, radius); // fade inward';
  const source=`const before = 1;\n${line}\nreturn edge;`;
  const edit={oldText:line+' to zero',newText:'    const edge = 1 - smoothstep(inner, outer, radius);'};
  expect(diagnostic(source,edit)).toMatchObject({pointer:'/patches/0/oldText',code:'not-found',candidates:[{
    anchor:'prefix',matchedLength:line.length,source:{startLine:2,endLine:2,text:line},
  }]});
  expect(()=>resolveTextEdits(source,sourceHash(source),[edit])).toThrow('未找到精确原文');
  const exact={...edit,oldText:line};
  expect(applyEdits(source,sourceHash(source),resolveTextEdits(source,sourceHash(source),[exact]))).toBe(source.replace(line,edit.newText));
});

test('wrong leading text can locate a unique suffix while ambiguous anchors remain unclaimed',()=>{
  const line='  const radius = measureRadius();',source=`first();\n${line}\nlast();`;
  expect(diagnostic(source,{oldText:'wrong'+line,newText:'updated();'})).toMatchObject({candidates:[{
    anchor:'suffix',matchedLength:line.length,source:{startLine:2,endLine:2,text:line},
  }]});
  expect(diagnostic('aa\naa',{oldText:'aXa',newText:'x'})).toMatchObject({code:'not-found',candidates:[]});
  expect(diagnostic('aa\naa',{oldText:'aa',newText:'x'})).toEqual({pointer:'/patches/0/oldText',code:'ambiguous',message:'patches[0].oldText: 匹配多处，请扩展唯一上下文'});
});

test.each(['\n','\r\n'])('partial exact matches become whole lines preserving literal replacement semantics (%j)',separator=>{
  const line='    const edge = smoothstep(inner, outer, radius); // keep this comment';
  const source=['before();',line,'after();'].join(separator);
  const edit={oldText:'smoothstep(inner, outer, radius)',newText:'1 - smoothstep(inner, outer, radius)'};
  const resolved=resolveTextEdits(source,sourceHash(source),[edit]);
  expect(resolved).toMatchObject([{startLine:2,endLine:2}]);
  expect(applyEdits(source,sourceHash(source),resolved)).toBe(source.replace(edit.oldText,edit.newText));
  expect(()=>resolveTextEdits(source,'stale',[edit])).toThrow('baseHash');
});

test('exact edits preserve deliberate newline joining and leading empty lines',()=>{
  for(const source of ['a\nb\nc','\nbc']){
    const edit={oldText:source.startsWith('\n')?'\n':'b\n',newText:'B'};
    expect(applyEdits(source,sourceHash(source),resolveTextEdits(source,sourceHash(source),[edit]))).toBe(source.replace(edit.oldText,edit.newText));
  }
});

test('disjoint edits on the same line merge while genuine character overlaps remain rejected',()=>{
  const source='before();\nconst edge = smoothstep(inner, outer, radius); // old comment\nafter();',hash=sourceHash(source);
  const edits=[{oldText:'old comment',newText:'new comment'},{oldText:'smoothstep(inner, outer, radius)',newText:'1 - smoothstep(inner, outer, radius)'}];
  const patches=resolveTextEdits(source,hash,edits);
  expect(patches).toHaveLength(1);
  expect(applyEdits(source,hash,patches)).toBe(source.replace(edits[0]!.oldText,edits[0]!.newText).replace(edits[1]!.oldText,edits[1]!.newText));
  expect(()=>resolveTextEdits(source,hash,[edits[1],{oldText:'inner, outer',newText:'0, 1'}])).toThrow('字符范围重叠');
});

test.each([
  ['a\nb\nc','b',''],['a\nb','b',''],['a\nb\nc','b\n',''],['a\nb\nc','\nb',''],
  ['a\nb\nc','\nb\n',''],['a\n','a','x'],['head\nlast','last',''],
  ['a\r\nb\r\nc','b\r',''],['abc','b','$& $$ $` $\''],['🌙x\nend','🌙',''],
])('line journal exactly preserves replacing %j / %j / %j',(source,oldText,newText)=>{
  const hash=sourceHash(source),patches=resolveTextEdits(source,hash,[{oldText,newText}]);
  expect(applyEdits(source,hash,patches)).toBe(source.replace(oldText,()=>newText));
});

test('adjacent deletions can leave blank lines without using legacy line deletion semantics',()=>{
  const source='first\nabc\nend',hash=sourceHash(source);
  const patches=resolveTextEdits(source,hash,[{oldText:'a',newText:''},{oldText:'bc',newText:''}]);
  expect(applyEdits(source,hash,patches)).toBe('first\n\nend');
  expect(()=>resolveTextEdits('abc',sourceHash('abc'),[{oldText:'a',newText:''},{oldText:'bc',newText:''}])).toThrow('代码不能为空');
  expect(()=>resolveTextEdits(source,hash,[{oldText:'abc',newText:'abc'}])).toThrow('未改变代码');
});

test('line expansion preserves every unique span across mixed newline boundaries',()=>{
  for(const source of ['ab\ncd\nef','ab\r\ncd\r\nef','\nab\ncd\n']){
    const hash=sourceHash(source);
    for(let start=0;start<source.length;start++)for(let end=start+1;end<=source.length;end++){
      const oldText=source.slice(start,end);
      if(source.indexOf(oldText)!==source.lastIndexOf(oldText))continue;
      for(const newText of ['','X','\n','X\nY','\r\n']){
        const expected=source.slice(0,start)+newText+source.slice(end);
        if(!expected.trim()||expected===source)expect(()=>resolveTextEdits(source,hash,[{oldText,newText}])).toThrow();
        else expect(applyEdits(source,hash,resolveTextEdits(source,hash,[{oldText,newText}]))).toBe(expected);
      }
    }
  }
});
