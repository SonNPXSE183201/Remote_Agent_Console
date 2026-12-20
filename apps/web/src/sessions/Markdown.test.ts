// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Markdown } from './Markdown'

afterEach(cleanup)
it('keeps raw markup and non-web links inert',()=>{
  const text='<img src=x onerror=alert(1)> [bad](javascript:alert(1))\n```html\n<script>alert(1)</script>\n```'
  const {container}=render(createElement(Markdown,{text}))
  expect(container.querySelector('img, script, a')).toBeNull()
  expect(container.textContent).toContain('<img')
  expect(container.querySelector('pre code')?.textContent).toBe('<script>alert(1)</script>')
})
it('renders lists, inline code and explicit web links',()=>{
  const {container,getByRole}=render(createElement(Markdown,{text:'- `build`\n- [Xem](https://example.org)'}))
  expect(container.querySelectorAll('ul li')).toHaveLength(2)
  expect(container.querySelector('code')?.textContent).toBe('build')
  expect(getByRole('link').getAttribute('href')).toBe('https://example.org')
})
