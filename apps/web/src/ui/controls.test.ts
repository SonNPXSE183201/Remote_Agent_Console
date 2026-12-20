// @vitest-environment jsdom
import { createElement } from 'react'
import { render, cleanup } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { StatusPill } from './controls'

afterEach(cleanup)
it.each([
  ['running','Đang chạy'],['approval','Cần duyệt'],['waiting','Chờ bạn'],['done','Xong'],
  ['quota','Hết hạn mức'],['error','Lỗi'],['idle','Rảnh']
] as const)('labels %s in Vietnamese',(status,label)=>{
  const view=render(createElement(StatusPill,{status}))
  expect(view.getByText(label)).toBeTruthy()
})
