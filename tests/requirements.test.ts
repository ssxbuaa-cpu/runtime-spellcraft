import {expect,test} from 'vitest';
import {compileUserRequirements,evaluateUserRequirements,requirementAnchors} from '../server/agent/requirements.ts';
import {FIXED_STEP} from '../src/runtime/Runtime.ts';

// Handwritten requirement strings and measurements test the host contract.
// They are not generated spell outputs or evidence of model-generation quality.
test('semantic anchors retain exact spans without restricting citations to an incomplete phrase enumeration',()=>{
  const prompt='先收拢，再展开。若碰到物体，才发光。';
  const anchors=requirementAnchors(prompt);
  for(const anchor of anchors)expect(prompt.slice(anchor.start,anchor.end)).toBe(anchor.quote);
  expect(anchors.map(source=>source.quote)).toEqual(expect.arrayContaining([prompt,'先收拢，再展开','若碰到物体，才发光','再展开']));
  expect(compileUserRequirements(prompt).requirements).toEqual([]); // Anchors are not executable assertions.
});
test('only explicit user completion clauses compile and retain exact raw provenance',()=>{
  const prompt='先形成闭合环，再展开， 6秒内结束。正常视距应能辨认。';
  const result=compileUserRequirements(prompt);
  expect(result.requirements).toHaveLength(1);
  expect(result.requirements[0]).toMatchObject({kind:'complete-by',seconds:6});
  const source=result.requirements[0]!.sources[0]!;
  expect(source.origin).toBe('user');expect(source.quote).toBe(' 6秒内结束');
  expect(prompt.slice(source.start,source.end)).toBe(source.quote);
  for(const clause of ['整个程序6秒内自然结束','整个招式必须在6秒内结束','The whole spell must end within 6 seconds.']){
    expect(compileUserRequirements(clause).requirements[0]?.seconds).toBe(6);
  }
  expect(compileUserRequirements('0.5秒内自然结束').requirements[0]?.seconds).toBe(.5);
  expect(compileUserRequirements('0秒内结束').requirements[0]?.seconds).toBe(0);
  expect(compileUserRequirements('整招在四秒内自然消散').requirements[0]?.seconds).toBe(4);
  expect(compileUserRequirements('五秒内结束').requirements[0]?.seconds).toBe(5);
  expect(compileUserRequirements('整个效果在二点五秒内结束').requirements[0]?.seconds).toBe(2.5);
});

test('ambiguous, conditional, optional and substage clocks never become a whole-spell deadline',()=>{
  for(const prompt of [
    '蓄力在2秒内结束，随后维持四秒',
    '如果5秒内结束则播放声音',
    '如果目标不存在，5秒内结束。',
    '建议用一个短时长，5秒内结束。',
    '先蓄力，2秒内结束，然后持续发射。',
    '关于第一阶段，5秒内结束。',
    '上述步骤逐个执行，5秒内结束。',
    '受到触发后，5秒内结束。',
    '从第二段开始时，5秒内结束。',
    '这不是整招期限，5秒内结束。',
    '建议5秒内结束',
    '不要在5秒内结束',
    '消散阶段5秒内结束',
    '命中后5秒内结束',
    '最终阶段开始后的5秒内结束',
    '可以5秒内结束，也可以8秒内结束',
    '比如“5秒内结束”',
    'The charge must end within 2 seconds.',
    'If the spell ends within 5 seconds, emit sparks.',
  ])expect(compileUserRequirements(prompt).requirements,prompt).toEqual([]);
  const conflicting=compileUserRequirements('5秒内结束。8秒内结束。');
  expect(conflicting.requirements).toEqual([]);expect(conflicting.unresolved).toHaveLength(2);
  const repeated=compileUserRequirements('5秒内结束。整个程序5秒内自然结束。');
  expect(repeated.requirements).toHaveLength(1);expect(repeated.requirements[0]!.sources).toHaveLength(2);
  // Nothing in this API accepts the designer's numeric plan or acceptance list.
  expect(compileUserRequirements('形成环，然后自然消散。').requirements).toEqual([]);
});

test('duration accepts real completion, rejects measured overruns and preserves insufficient evidence',()=>{
  const requirements=compileUserRequirements('6秒内结束');
  const assess=(status:unknown,elapsed:unknown)=>evaluateUserRequirements(requirements,{status,elapsed});
  expect(assess('finished',5.5).verdict).toBe('success');
  expect(assess('finished',6+FIXED_STEP).verdict).toBe('success');
  // Historical gold ribbon reported 6.033333s despite an AI pass. This is a
  // handwritten regression measurement, not a copied or modified model output.
  expect(assess('finished',6+2*FIXED_STEP)).toMatchObject({applicable:true,verdict:'failure',checks:[{actual:{elapsed:6+2*FIXED_STEP},expected:{seconds:6,fixedStepTolerance:FIXED_STEP}}]});
  expect(assess('running',6).verdict).toBe('insufficient');
  expect(assess('running',6+FIXED_STEP).verdict).toBe('insufficient');
  expect(assess('running',6+2*FIXED_STEP).verdict).toBe('failure');
  for(const status of ['cancelled','error',undefined])expect(assess(status,7).verdict).toBe('insufficient');
  for(const elapsed of [undefined,NaN,Infinity,-1])expect(assess('finished',elapsed).verdict).toBe('insufficient');
});

test('cleanup, conflicting lifecycle facts and missing applicability never imply success',()=>{
  const requirements=compileUserRequirements('5秒内结束');
  expect(evaluateUserRequirements(requirements,{status:'running',elapsed:3,naturalCompletion:{observed:false,status:'running',elapsed:3}}).verdict).toBe('insufficient');
  expect(evaluateUserRequirements(requirements,{status:'finished',elapsed:3,naturalCompletion:{observed:false,status:'running',elapsed:3}}).verdict).toBe('insufficient');
  expect(evaluateUserRequirements(requirements,{status:'finished',elapsed:3,naturalCompletion:{observed:true,status:'finished',elapsed:3}}).verdict).toBe('success');
  expect(evaluateUserRequirements(requirements,{status:'finished',elapsed:3,naturalCompletion:{observed:true,status:'finished',elapsed:4}}).verdict).toBe('insufficient');
  expect(evaluateUserRequirements(compileUserRequirements('持续旋转'),{status:'finished',elapsed:3})).toMatchObject({applicable:false,verdict:'insufficient',checks:[]});
});

test('English sentences retain decimal spans and accept whole-spell completion vocabulary and number words',()=>{
  for(const [clause,seconds] of [
    ['The entire effect must dissipate within six seconds.',6],
    ['The spell should naturally finish in two point five seconds.',2.5],
    ['The whole program shall be complete by twenty-one seconds.',21],
    ['End within one hundred and five seconds.',105],
    ['The effect must fade out no later than 0.5 seconds.',.5],
    ['The effect must end within 6 secs.',6],
    ['The whole spell needs to finish within 0 s.',0],
  ] as const){
    const prompt=`Form a ring. ${clause} Leave the floor unchanged.`,result=compileUserRequirements(prompt);
    expect(result.requirements[0]?.seconds,prompt).toBe(seconds);
    for(const anchor of result.anchors)expect(prompt.slice(anchor.start,anchor.end)).toBe(anchor.quote);
    for(const source of result.requirements[0]!.sources)expect(prompt.slice(source.start,source.end)).toBe(source.quote);
    expect(evaluateUserRequirements(result,{status:'finished',elapsed:seconds}).checks[0]!.reason).toContain('Observed natural completion');
  }
});

test('English conditional, relative, optional and conflicting clocks remain unresolved',()=>{
  for(const prompt of [
    'If the target is absent, the whole spell must end within six seconds.',
    'The effect must finish within 5 seconds, if the target is absent.',
    'After impact, the whole spell must end within 5 seconds.',
    'During the charging phase, end within two seconds.',
    'Optionally, the effect should dissipate within six seconds.',
    'For example, the effect must end within 6 s.',
    'For example, e.g. the effect must end within six seconds.',
    'e.g., the effect must end within six seconds.',
    'The effect must not end within six seconds.',
    'The charge must finish within two seconds.',
    'The whole spell must end within one two seconds.',
    'The effect must end within five seconds after impact.',
    'The effect must end within five seconds or six seconds.',
  ])expect(compileUserRequirements(prompt).requirements,prompt).toEqual([]);
  const conflict=compileUserRequirements('The effect must end within six seconds. The spell must finish within 7 seconds.');
  expect(conflict.requirements).toEqual([]);expect(conflict.unresolved).toHaveLength(2);
  const repeated=compileUserRequirements('The spell must end within 2.5 seconds. The effect must end within two point five seconds.');
  expect(repeated.requirements[0]!.sources).toHaveLength(2);
  expect(compileUserRequirements('If hit, emit sparks. The whole spell must end within 6 seconds.').requirements[0]?.seconds).toBe(6);
});
