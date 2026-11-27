import assert from 'node:assert/strict'
import {before, after, test} from 'node:test'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
let server, Form, Card
before(async()=>{
 server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
 ;({QuestionFormCard:Form}=await server.ssrLoadModule('/src/features/chat/components/QuestionFormCard.tsx'))
 ;({RenderCard:Card}=await server.ssrLoadModule('/src/features/chat/components/RenderCard.tsx'))
})
after(async()=>await server?.close())
const form={id:'direction',title:'先定方向',questions:[{id:'price',label:'要不要价格？',type:'radio',options:['不显示价格','显示价格']},{id:'extra',label:'补充',type:'textarea'}]}
test('历史已回答表单显示实际答案，不再显示0/2和空的可选控件',()=>{
 const html=renderToStaticMarkup(React.createElement(Form,{form,interactive:false,answered:true,answerMessage:'[form answers — direction]\n- 要不要价格？: 显示价格\n- 补充: 首发 ¥399\n保持居中',onSubmit:()=>{throw new Error('不应提交')}}))
 assert.match(html,/已回答/);assert.match(html,/显示价格/);assert.match(html,/首发 ¥399/);assert.match(html,/保持居中/)
 assert.doesNotMatch(html,/0\/2|<textarea|role="radio"|qf-submit/)
})
test('只选样帧的历史确认不伪造表单答案',()=>{
 const html=renderToStaticMarkup(React.createElement(Form,{form,interactive:false,answered:true,answerMessage:'[sketch — dark] 用这个方向',onSubmit:()=>{}}))
 assert.match(html,/已在后续消息中确认方向/);assert.doesNotMatch(html,/qf-saved-answers|0\/2/)
})
test('尚未回答的表单仍可选择和提交',()=>{
 const html=renderToStaticMarkup(React.createElement(Form,{form,interactive:true,onSubmit:()=>{}}))
 assert.match(html,/0\/2/);assert.match(html,/role="radio"/);assert.match(html,/qf-submit/)
})
test('仅获准的当前修改轮显示出片按钮，历史修改卡不伪称渲染历史稿',()=>{
 const props={projectId:'fixture',outcome:{kind:'edited'},onOpenWorkbench:()=>{}}
 const current=renderToStaticMarkup(React.createElement(Card,{...props,allowRenderDraft:true}))
 const historical=renderToStaticMarkup(React.createElement(Card,props))
 assert.match(current,/正在核对工作稿状态/);assert.match(current,/disabled/);assert.doesNotMatch(historical,/出片生成新版本/)
 assert.match(historical,/在工作台查看/)
})

test('超时保稿可直达渲染，未保稿的失败不能伪造可出片入口',()=>{
 const props={projectId:'fixture',allowRenderDraft:true,outcome:{kind:'failed',reason:'制作超时',errorCode:'agent_timeout',draftKept:true}}
 const kept=renderToStaticMarkup(React.createElement(Card,props))
 assert.match(kept,/保留在工作稿里/)
 const lost=renderToStaticMarkup(React.createElement(Card,{...props,outcome:{...props.outcome,draftKept:false}}))
 assert.doesNotMatch(lost,/当前工作稿出片/)
})

test('无首版也未开实时预览时，工作台紧凑卡仍可核对保留稿再出片；历史轮不开放',()=>{
 const props={projectId:'fixture',variant:'compact',outcome:{kind:'failed',reason:'制作超时',errorCode:'agent_timeout',draftKept:true}}
 const current=renderToStaticMarkup(React.createElement(Card,{...props,allowRenderDraft:true}))
 assert.match(current,/当前工作稿出片/)
 assert.match(current,/正在核对工作稿状态/)
 assert.match(current,/disabled/)
 assert.doesNotMatch(current,/<video/)
 const historical=renderToStaticMarkup(React.createElement(Card,props))
 assert.doesNotMatch(historical,/当前工作稿出片/)
 const edited=renderToStaticMarkup(React.createElement(Card,{...props,outcome:{kind:'edited'},allowRenderDraft:true}))
 assert.match(edited,/当前工作稿出片/)
})
