// Confluence: "Check against decisions" in the menu that appears when text is selected on a published page.
import React from 'react';
import ForgeReconciler, { Spinner, useProductContext } from '@forge/react';
import { SelectionCheck } from './shared.jsx';

function Selection() {
  const context = useProductContext();
  if (!context) return <Spinner label="Reading the selection" />;
  return <SelectionCheck text={context.extension?.selectedText || ''} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <Selection />
  </React.StrictMode>,
);
