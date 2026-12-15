import {chromium} from 'playwright-core'
let input=''
for await(const chunk of process.stdin)input+=chunk
const browser=await chromium.launch()
try{
 const page=await browser.newPage({javaScriptEnabled:false,offline:true})
 await page.route('**/*',r=>r.abort())
 await page.setContent(input,{timeout:5000})
 const images=[]
 for(const [width,height] of [[390,844],[1366,850]]){
 await page.setViewportSize({width,height})
 images.push({width,height,base64:(await page.screenshot({type:'jpeg',quality:72,timeout:5000})).toString('base64')})
 }
 process.stdout.write(JSON.stringify(images))
}finally{await browser.close()}
