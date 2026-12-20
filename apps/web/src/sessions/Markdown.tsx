import type { ReactNode } from 'react'

// Only recognize explicit HTTP(S) destinations. Everything else stays a text node.
function inline(line:string) {
  return line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/gi).map((part,i)=>{
    if(i%2===0)return part
    if(part.startsWith('`'))return <code key={i}>{part.slice(1,-1)}</code>
    if(part.startsWith('**'))return <b key={i}>{part.slice(2,-2)}</b>
    const sep=part.indexOf('](')
    return <a key={i} target="_blank" rel="noopener noreferrer" href={part.slice(sep+2,-1)}>{part.slice(1,sep)}</a>
  })
}

export function Markdown({text}:{text:string}) {
  const lines=text.replaceAll('\r\n','\n').split('\n')
  const blocks:ReactNode[]=[]
  for(let i=0;i<lines.length;){
    const key=i
    const line=lines[i++]
    if(line.trimStart().startsWith('```')){
      const code=[]
      while(i<lines.length&&!lines[i].trimStart().startsWith('```'))code.push(lines[i++])
      i++
      blocks.push(<pre key={key}><code>{code.join('\n')}</code></pre>)
    } else if(/^\s*(?:[-*+] |\d+\. )/.test(line)){
      const numbered=/^\s*\d/.test(line)
      const Tag=numbered?'ol':'ul'
      const prefix=numbered?/^\s*\d+\. /:/^\s*[-*+] /
      const items=[line]
      while(i<lines.length&&prefix.test(lines[i]))items.push(lines[i++])
      blocks.push(<Tag key={key}>{items.map((item,j)=><li key={j}>{inline(item.replace(prefix,''))}</li>)}</Tag>)
    } else if(line)blocks.push(<p key={key}>{inline(line)}</p>)
  }
  return <div className="markdown">{blocks}</div>
}
