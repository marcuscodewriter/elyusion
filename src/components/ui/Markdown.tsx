import { Box, Heading, Link, ListItem, Text, UnorderedList } from '@chakra-ui/react';
import type { ReactNode } from 'react';

/** Tiny markdown renderer for the bundled legal documents: #/### headings, paragraphs, - lists, **bold**, and links. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    out.push(t.startsWith('**') ? <b key={i++}>{t.slice(2, -2)}</b> : <Link key={i++} href={t} isExternal color="#9cc4ff">{t}</Link>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ source }: { source: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(<UnorderedList key={`l${blocks.length}`} ml={6} mb={4} color="#c3cde3" lineHeight="1.85">{list.map((l, i) => <ListItem key={i}>{inline(l)}</ListItem>)}</UnorderedList>);
      list = [];
    }
  };
  source.split('\n').forEach((raw) => {
    const line = raw.trim();
    if (line.startsWith('- ')) return void list.push(line.slice(2));
    flush();
    if (!line) return;
    if (line.startsWith('### ')) blocks.push(<Heading key={blocks.length} fontSize="2xl" mt={8} mb={3} color="#dbe3f4">{line.slice(4)}</Heading>);
    else if (line.startsWith('# ')) blocks.push(<Heading key={blocks.length} fontSize={{ base: '4xl', md: '5xl' }} mb={4}>{line.slice(2)}</Heading>);
    else blocks.push(<Text key={blocks.length} mb={3} color="#c3cde3" lineHeight="1.85">{inline(line)}</Text>);
  });
  flush();
  return <Box>{blocks}</Box>;
}
