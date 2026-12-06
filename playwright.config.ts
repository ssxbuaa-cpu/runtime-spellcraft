import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./browser-tests',timeout:180000,workers:1,fullyParallel:false,
  outputDir:'.local/browser-results',reporter:[['list'],['json',{outputFile:'.local/browser-results.json'}]],
  use:{baseURL:'http://127.0.0.1:4175',headless:true,locale:'zh-CN',viewport:{width:1200,height:900},
    launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']},
    screenshot:'only-on-failure',trace:'retain-on-failure'},
  webServer:{command:'npm run dev -- --port 4175 --mode test',url:'http://127.0.0.1:4175',reuseExistingServer:false,timeout:30000},
});
