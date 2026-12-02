export interface ServerlessDispatchInput {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Buffer;
}

export interface ServerlessDispatchOutput {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
}

export declare function dispatchToNestServerless(
  input: ServerlessDispatchInput,
): Promise<ServerlessDispatchOutput>;
