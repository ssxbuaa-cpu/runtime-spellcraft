import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe,it,expect} from 'vitest';
import {renderDocumentation} from '../scripts/documentation.ts';

describe('repository documentation',()=>{
  it('publishes a complete offline link graph with the original Markdown and source files',()=>{
    const root=resolve('.'),files=renderDocumentation(root);
    for(const [file,content] of files){
      if(file.endsWith('.txt')){
        const original=file.slice('docs/source/'.length,-'.txt'.length);
        expect(content).toBe(readFileSync(resolve(root,original),'utf8'));
        continue;
      }
      expect(content).not.toContain('<!-- DOC_');
      expect(content).not.toMatch(/<script[^>]+src=/); // Inline locale switch also works over file://.
      expect(content).toContain('data-doc-lang="en"');
      expect(content).toContain('data-doc-lang="zh-CN"');
      const ids=[...content.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]!);
      expect(new Set(ids).size).toBe(ids.length);
      for(const match of content.matchAll(/\b(?:href|src)="([^"]+)"/g)){
        const url=new URL(match[1]!.replaceAll('&amp;','&'),`https://docs.invalid/${file}`);
        if(url.origin!=='https://docs.invalid')continue;
        const target=decodeURIComponent(url.pathname.slice(1));
        if(target==='index.html')continue; // The separately built application.
        if(existsSync(resolve(root,'public',target)))continue; // Vite preserves public assets in dist.
        expect(files.has(target),`${file} -> ${target}`).toBe(true);
        if(url.hash)expect(files.get(target),`${target}${url.hash}`).toContain(`id="${decodeURIComponent(url.hash.slice(1))}"`);
      }
    }
    expect(files.get('docs/index.html')).toContain('Agent 工具为什么这样划分');
    const overview=files.get('docs/index.html')!;
    expect([...overview.matchAll(/src="\.\.\/showcase\/astral-crown-(?:zh|en)\.png"/g)]).toHaveLength(4);
    expect(overview).toContain('DeepSeek settings → API Key');
    expect(overview).toContain('DeepSeek 设置 → API Key');
    expect(files.get('docs/agent-tools.html')).toContain('当前入口清单');
    expect([...files.keys()].some(path=>path.includes('.env.local'))).toBe(false);
  });
});
