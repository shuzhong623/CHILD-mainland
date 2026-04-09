import React from 'react';
import ChildLanguage from './modules/child-language/ChildLanguage';

export default function App() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
      <div className="page" style={{ flex: 1 }}>
        <ChildLanguage />
      </div>
    </div>
  );
}
