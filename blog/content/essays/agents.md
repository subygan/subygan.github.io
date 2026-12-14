---
title: (mostly) successful cases of software rewrites with agents in 2026
emoji: 🎲
description: skillful orchestrators are able to deploy teams of agents to compress multi-year projects into a few weeks.
date: 2026-02-26
location: springhill, nashville
layout: base
tags: ["essay", "tech", "software"]
---

Throughout 2026 there have been examples of successful agent usage at a shocking scale, some in production no less. *(originally written in Feb 2026; updated as new cases land.)*

## [bun](https://bun.sh)

Jarred Sumner, the founder of Bun, ported Bun from Zig to Rust in [this PR](https://github.com/oven-sh/bun/pull/30412). it was a `+1,009,257 -4,024` line change that passed the full test suite across platforms, and he merged it.

this is crazy because bun is a serious, performance-obsessed runtime — porting ~1M lines of systems code without regressing benchmarks or breaking the test suite would normally be a multi-year risk most teams wouldn't even consider.

## [ladybird](https://ladybird.org/)

after struggling with swift in the browser for a year or so, andreas kling (the bdfl for ladybird) concluded it was [not worth pursuing swift](https://github.com/LadybirdBrowser/ladybird/issues/933). it was a rebellious choice for a browser at the time, but ffi in swift still needs a ton of work.

after this, andreas and the team decided to accept rust as a possibility since chrome and firefox already have rust in their codebases, and they ported [libJS](https://github.com/LadybirdBrowser/ladybird/tree/master/Libraries/LibJS), a core part of ladybird.

> The lexer, parser, AST, and bytecode generator are relatively self-contained and have extensive test coverage through test262, which made them a natural starting point.

this was such a wise choice because andreas also had a target format that needed to be byte-accurate, which meant there was no room for agents to slop. there is only one correct solution; everything else can be discarded.

the entire port took about 2 weeks and 20K lines of rust, resulting in byte-for-byte accurate output with no noticeable performance regression.

[blog](https://ladybird.org/posts/adopting-rust/)

[code](https://github.com/LadybirdBrowser/ladybird/pull/8104)

## [cloudflare](https://www.cloudflare.com/)

an engineering manager from cloudflare rebuilt Next.js on top of vite using a team of ai agents.

the key things here were:

- this had been scoped and tried before in some form or other with projects like opennext
- getting to this level of accuracy would normally have taken a few engineers several months to a year

the team also had a few things going for them:

- Next.js is well-specified and has extensive documentation
- Next.js has an elaborate test suite
- Vite is an excellent foundation, with multiple platforms already supported on top of it

the process looked like this:

1. Define a task ("implement the next/navigation shim with usePathname, useSearchParams, useRouter").
2. Let the AI write the implementation and tests.
3. Run the test suite.
4. If tests pass, merge. If not, give the AI the error output and let it iterate.

in a loop.

a few things that caught my attention:

> Most abstractions in software exist because humans need help. We couldn't hold the whole system in our heads, so we built layers to manage the complexity for us. Each layer made the next person's job easier....
>
> AI doesn't have the same limitation. It can hold the whole system in context and just write the code. It doesn't need an intermediate framework to stay organized. It just needs a spec and a foundation to build on.

[blog](https://blog.cloudflare.com/vinext/)

[code](https://github.com/cloudflare/vinext?tab=readme-ov-file)

## [anthropic](https://www.anthropic.com/)

Nicholas Carlini from Anthropic ran 16 parallel agents in a "clean room" environment (no internet) with only the rust standard library and GCC as a reference oracle to build a working C compiler from scratch in rust — roughly 100K lines of code capable of compiling Linux 6.9, PostgreSQL, Redis, SQLite, and FFmpeg.

for reference, gcc has been worked on since 1987, with millions of hours of developer time behind it. while this compiler doesn't match gcc's decades of optimizations or code generation quality, getting a clean-room multi-agent team to compile real-world C codebases in two weeks is still wild.

while there are real limitations to this implementation, it is a clear sign of things to come. in the hands of a compiler specialist, i have no doubt that the results will be a lot cooler.

[blog](https://www.anthropic.com/engineering/building-c-compiler)

[code](https://github.com/anthropics/claudes-c-compiler)


## [cursor](https://cursor.com/)

the cursor team had a fleet of agents rebuild SQLite straight from its 835-page manual. the result was a replica in rust that passed 100% of a held-out test suite.

this fits the same shape as the others. SQLite is famously well-specified and has one of the most exhaustive test suites in all of software. so the agents had a byte accurate target to converge towards and no room to slop.

the interesting wrinkle here was cost. it varied 15x depending on which model mix they used. which hints that orchestration is not just about correctness anymore, but about picking the right model for the right task to keep the whole thing economical.

[tweet](https://x.com/cursor_ai/status/2079256614238814551)


## [react](https://react.dev/)

joseph savona from the react team ported the React Compiler from typescript to rust. a `+123,289 -306` line PR touching 461 files. merged.

the architecture was heavily guided by humans but the majority of the code was written by ai. he set the architecture, the testing and verification strategy, and the incremental migration approach, then kept a close eye on code quality while the agents did the porting.

it follows the same recipe as the others. it's a pass-by-pass port of the existing typescript compiler — same intermediate representation (HIR with a control-flow graph and SSA), same series of passes, same algorithms. and the existing fixture suite gave the agents a precise target: all fixtures pass. the main human-shaped work was in the data representation, using arena-like structures and indices to fit rust's borrowing system.

[code](https://github.com/react/react/pull/36173)


## interesting things in common

- each of these projects was clearly scoped ahead of time with a deep level of detail — in most cases they were reimplementations, making it easier to break the project into well-defined tasks for the agents.
- there were extensive test suites giving clear, automated feedback on what was working and what wasn't.
- individual sandboxed environments for each task enabled agents to work independently and resolve merge conflicts without stepping on each other.
- all dependencies were locked, so the agents' only goal was converging on test compatibility rather than chasing shifting dependencies.

all of these feel obvious in hindsight, but they are hard to replicate and apply only to a narrow set of software systems, because most software problems:

- do not have such extensive tests.
- have unclear problem shapes, making it hard to even know where to start.
- let agents introduce slop into ambiguous specs, creating more confusion than progress.