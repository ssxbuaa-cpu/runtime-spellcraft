import {Linter,type Rule} from 'eslint';
import globals from 'globals';

// Check lexical scope without executing code or pretending to type-check native
// Quarks/THREE objects. Runtime interface compatibility still needs integration QA.
const linter=new Linter();
const sourceBody:Rule.RuleModule={meta:{schema:[]},create(context){return {Program(node){
  const entry=node.body[0];
  if(entry?.type!=='ExpressionStatement'||entry.expression.type!=='FunctionExpression')return;
  const statements=entry.expression.body.body.filter(statement=>!(statement.type==='ExpressionStatement'&&statement.expression.type==='Literal'&&typeof statement.expression.value==='string'));
  if(statements.length!==1)return;
  const statement=statements[0]!;
  if(statement.type==='FunctionDeclaration'||statement.type==='ExpressionStatement'&&['ArrowFunctionExpression','FunctionExpression'].includes(statement.expression.type))
    context.report({node:statement,message:'source 是宿主已注入参数的 JavaScript 函数体；当前只声明了未调用的函数，内部 return 不会执行，宿主实际得到 undefined。删除最外层 function/箭头函数包装，直接保留函数体语句及顶层 return；不要修改内部返回对象或重新猜测 Quarks 构造接口。'});
}};}};
export type SourceScope='program'|'code'|'model';
export interface SourceDiagnostic {line:number;column:number;message:string}
export class SourceCheckError extends Error {
  constructor(readonly source:string,readonly scope:SourceScope,readonly diagnostics:SourceDiagnostic[]){
    super('代码静态检查失败（未执行代码）：'+diagnostics.map(d=>`source:${d.line}:${d.column}: ${d.message}`).join('\n')+'。请在原步骤修正语法、参数或局部声明；宿主不会补变量或改写源码。');
  }
}

export function checkNodeScope(source:string,scope:SourceScope='program'):void{
  const parameters=scope==='model'?'Q,THREE,shared,own':scope==='code'?'Q,THREE,shared,own,config,world,RAPIER,assets':'Q,THREE,shared,own,config,world,RAPIER';
  const errors=linter.verify(`(function(${parameters}){\n"use strict";\n${source}\n});`,[{
    languageOptions:{ecmaVersion:'latest',sourceType:'script',globals:globals.browser},
    plugins:{native:{rules:{'source-body':sourceBody}}},
    linterOptions:{noInlineConfig:true},rules:{
      'no-undef':'error','no-unreachable':'error',
      'native/source-body':'error',
    },
  }]).filter(d=>d.severity===2);
  if(errors.length)throw new SourceCheckError(source,scope,errors.map(d=>({line:Math.max(1,d.line-2),column:d.column,message:d.message})));
}
