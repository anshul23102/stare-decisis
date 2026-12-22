// Jira: section in the work item's sidebar showing decisions this work item contradicts, plus decisions made in its comments.
import React from 'react';
import ForgeReconciler from '@forge/react';
import { ContainerView } from './shared.jsx';

ForgeReconciler.render(
  <React.StrictMode>
    <ContainerView />
  </React.StrictMode>,
);
