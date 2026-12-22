import React from 'react';
import { createRoot } from 'react-dom/client';

export default (Component, node = null) => new Promise((resolve, reject) => {
  let defaultNode = null;

  if (!node) {
    defaultNode = document.createElement('div');
    defaultNode.setAttribute('data-portal', '');
    document && document.body && document.body.appendChild(defaultNode);
  }

  const root = createRoot(node || defaultNode);
  root.render(
    <Component
      onClose={() => {
        setTimeout(() => {
          if (node) {
            root.unmount();
          } else if (defaultNode) {
            root.unmount();
            document && document.body && document.body.removeChild(defaultNode);
            defaultNode = null;
          }

          resolve();
        }, 0);
      }}
    />
  );
});
