// node:assert 브라우저 대체 — uma-skill-tools가 사용하는 strict assert만 구현
function assertFn(cond: any, msg?: string): asserts cond {
	if (!cond) throw new Error(msg || 'Assertion failed');
}
export const strict = assertFn;
export default assertFn;
