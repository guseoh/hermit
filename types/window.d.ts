// 화면 스크립트가 window에 내놓는 이름들. 있는 이름인지는 ESLint(hermit/known-window-name)가 본다.
interface Window { [name: string]: any }
