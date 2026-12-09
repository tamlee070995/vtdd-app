import { Fragment } from "react";
import styles from "./TradeinFeePreview.module.css";

function trimLink(value: string) {
  let link=value.replace(/[.,;!?:…]+$/u,"");
  const pairs: Record<string,string>={")":"(","]":"[","}":"{"};
  for (let close=link.at(-1)??""; pairs[close]; close=link.at(-1)??"") {
    const characters=[...link];
    if(characters.filter(value=>value===close).length<=characters.filter(value=>value===pairs[close]).length) break;
    link=link.slice(0,-1);
  }
  return link;
}

export default function TradeinFeeNote({ note }: {note: string}) {
  return <span className={styles.noteText}>{note.split(/(?<![\p{L}\p{N}])((?:https?:\/\/|www\.)[^\s<>"']+)/giu).map((part,index)=>{
    if(index%2===0) return part;
    const href = trimLink(part);
    let url: URL;
    try { url = new URL(/^www\./i.test(href)?"https://"+href:href); }
    catch { return part; }
    if (!["https:","http:"].includes(url.protocol) || url.username || url.password) return part;
    return <Fragment key={index}><a href={url.href} target="_blank" rel="noopener noreferrer">{href}</a>{part.slice(href.length)}</Fragment>;
  })}</span>;
}
