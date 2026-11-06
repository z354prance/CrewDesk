// Run through the host browser tool against an ISOLATED synthetic installation only.
export async function runChecks(tab) {
 const results=[];
 const button=(name)=>tab.playwright.getByRole('button',{name,exact:true});
 await button('Catch up').click();
 const dialog=tab.playwright.getByRole('dialog');
 if(!(await dialog.innerText()).includes('Current unread activity'))throw Error('Catch-up summary missing');results.push('catch-up');
 await button('Close').press('Tab');
 if(!await tab.playwright.evaluate(()=>!!document.activeElement.closest('[role=dialog]')))throw Error('Dialog focus escaped');results.push('keyboard-focus');
 await button('Close').click();await button('Activity alerts').click();
 await tab.playwright.getByRole('combobox',{name:'In-app activity alerts',exact:true}).selectOption('digest');await button('Save preferences').click();
 await button('Activity alerts').click();if(await tab.playwright.getByRole('combobox',{name:'In-app activity alerts',exact:true}).getAttribute('name')!=='mode')throw Error('Preference control missing');results.push('preferences');
 await button('Save preferences').click();await button('Your access').click();if(!(await dialog.innerText()).includes('Team manager'))throw Error('Access explanation missing');results.push('access-summary');await button('Close').click();
 await tab.playwright.locator('a[title="Personal notes"]').click();await button('+ New').click();
 await tab.playwright.getByRole('textbox',{name:'Title',exact:true}).fill('Automated workflow check');await tab.playwright.getByRole('textbox',{name:'Note',exact:true}).fill('Synthetic workflow check; never production data.');
 await tab.playwright.locator('#nState').getByText('Saved',{exact:true}).waitFor({state:'visible'});results.push('note-autosave');
 await tab.reload();await tab.playwright.getByText('Automated workflow check',{exact:true}).waitFor({state:'visible'});results.push('note-survives-reload');
 const errors=await tab.dev.logs({levels:['error'],limit:10});if(errors.length)throw Error('Browser console errors: '+errors.map(e=>e.message).join(';'));
 return {passed:results,consoleErrors:0};
}

export async function runScheduleCheck(tab) {
 await tab.playwright.locator('a[title="Schedule"]').click();
 await tab.playwright.getByRole('button',{name:/Lani K, Mon,/}).click();
 await tab.playwright.getByLabel('Shift starts',{exact:true}).fill('08:00');
 const end=tab.playwright.getByLabel('Ends',{exact:true}), previous=await end.getAttribute('value');
 await end.fill(previous==='17:00'?'16:00':'17:00');await tab.playwright.getByRole('button',{name:'Save',exact:true}).click();
 await tab.playwright.getByRole('button',{name:/^Publish(?: changes)?$/}).click();
 if(!(await tab.playwright.getByRole('dialog').innerText()).includes('changed day'))throw Error('Schedule preview absent');
 await tab.playwright.getByRole('button',{name:'Set coverage minimum',exact:true}).click();
 await tab.playwright.getByLabel('Minimum agents (0 turns warnings off)',{exact:true}).fill('0');
 await tab.playwright.getByRole('button',{name:'Save minimum',exact:true}).click();
 await tab.playwright.getByRole('button',{name:/^Publish(?: changes)?$/}).click();
 await tab.playwright.getByRole('button',{name:'Publish schedule',exact:true}).click();
 if(!(await tab.playwright.locator('#toast').innerText()).startsWith('Published.'))throw Error('Publication failed');
 return {passed:['schedule-editor','coverage-configuration','schedule-preview','schedule-publication']};
}
