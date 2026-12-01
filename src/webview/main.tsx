import { render } from 'preact';
import { App } from './App';
import { getVsCodeApi } from './vscodeApi';

render(<App vscode={getVsCodeApi()} />, document.body);
