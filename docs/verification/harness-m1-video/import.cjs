const { chromium }=require('playwright')
const base=process.env.M1_URL||'http://127.0.0.1:58394'
const ws=process.env.M1_WORKSPACE
const dir=process.env.M1_VIDEO
;(async()=>{
 const browser=await chromium.launch({headless:false,channel:process.env.M1_BROWSER||"msedge"})
 try{
 for(const width of [1320,390]){
 const viewport={width,height:820}
 const ctx=await browser.newContext({viewport,recordVideo:{dir,size:viewport}})
 const p=await ctx.newPage()
 const login=await ctx.request.post(base+'/api/v1/login/access-token',{form:{username:process.env.FIRST_SUPERUSER,password:process.env.FIRST_SUPERUSER_PASSWORD}})
 const {access_token,tenant_id}=await login.json()
 await p.addInitScript(({access_token,tenant_id})=>{localStorage.setItem('synapse:access-token',access_token);localStorage.setItem('synapse:tenant-id',tenant_id)},{access_token,tenant_id})
 p.on('pageerror',e=>console.log(e.message.slice(0,160)))
 p.setDefaultTimeout(15000)
 try{
 await p.goto(base+'/w/'+ws+'/plugins')
 const choose=p.locator('[data-plugin-picker]')
 await choose.waitFor()
 await choose.focus()
 const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.keyboard.press('Enter')])
 await picker.setFiles(process.env.M1_ARCHIVE)
 const dialog=p.getByRole('dialog')
 await dialog.waitFor()
 await dialog.locator('summary').click()
 await p.waitForTimeout(450)
 await p.keyboard.press('Escape')
 await dialog.waitFor({state:'hidden'})
 if(!await choose.evaluate(el=>el===document.activeElement))throw Error('focus restoration')
 await p.locator('input[type=file]').last().setInputFiles(process.env.M1_ARCHIVE)
 await dialog.getByRole('button',{name:'确认导入'}).click()
 await p.getByText('相同版本已存在，未重复导入。').waitFor()
 const input=p.getByPlaceholder('按插件名或标识搜索')
 await input.fill('no-match')
 await input.press('Enter')
 await p.getByText('没有匹配的插件').waitFor()
 await p.getByRole('button',{name:'重置',exact:true}).click()
 await p.getByText(/Platform Minimal/).first().waitFor()
 if(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('overflow')
 await p.waitForTimeout(500)
 console.log(width,'PASS')
 }catch(e){console.log(p.url(),(await p.locator('body').innerText()).slice(-400));throw e}
 finally{await ctx.close();console.log(await p.video().path())}
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})


