import { useEffect, useState } from 'react';
import PageShell from './PageShell';
import Panel from './Panel';
import Markdown from './Markdown';
import { LoadingSpinner } from './LoadingSpinner';

export default function LegalPage({ file }: { file: string }) {
  const [text, setText] = useState<string>();
  useEffect(() => {
    fetch(file).then((r) => r.text()).then(setText).catch(() => setText('Unable to load this document.'));
  }, [file]);
  return (
    <PageShell maxW="container.md">
      <Panel>{text === undefined ? <LoadingSpinner /> : <Markdown source={text} />}</Panel>
    </PageShell>
  );
}
