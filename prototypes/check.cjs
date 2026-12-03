// Запуск с локальными playwright-core и Chromium, по одному маршруту за раз.
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const path=require('node:path'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
 try{for(const width of [1280,390])for(const mode of process.argv.includes('--edition')?['poster-edition','list-edition']:['poster','list','agenda']){
 const page=await browser.newPage({viewport:{width,height:width===390?844:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(pathToFileURL(path.join(__dirname,mode+'.html')).href);
 await page.screenshot({path:path.join(__dirname,`${mode}-${width}.png`),fullPage:true});
 const checkWidth=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await checkWidth();if(mode.endsWith('-edition')&&width===390)await page.getByText('Фильтры',{exact:true}).click();
 await page.getByLabel('Город').selectOption('Казань');
 if(mode==='agenda')await page.getByRole('button',{name:'20 марта'}).click();else await page.getByLabel('Дата',{exact:true}).selectOption('20');
 assert.equal(await page.locator('article').count(),1);
 const press=async(name)=>{const target=page.getByRole('link',{name}).or(page.getByRole('button',{name,exact:true}));
 for(let i=0;i<32;i++){await page.keyboard.press('Tab');if(await target.evaluate(el=>el===document.activeElement)){await page.keyboard.press('Enter');return}}throw Error('Недоступно с клавиатуры: '+name)};
 await press('Студия печатной графики');await page.getByText('Показ печатных техник').waitFor();await checkWidth();
 if(mode.endsWith('-edition'))await page.screenshot({path:path.join(__dirname,`${mode}-detail-${width}.png`),fullPage:true});
 await press('Записаться очно');await checkWidth();await press('Подтвердить участие');await page.getByText('Запись подтверждена').waitFor();await checkWidth();
 await page.reload();await page.getByText('Запись подтверждена').waitFor();assert.deepEqual(errors,[]);await page.close();console.log(mode,width,'OK')
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
