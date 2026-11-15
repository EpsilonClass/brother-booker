# Heres how to run the test environment after you make changes or add tests

## Requirements

Check if you have the requirements by running `npm run test:check-reqs`. This checks that Docker Desktop is running as well as being installed. If you don't have the requirements, install them:

- Supabase CLI
- Docker Desktop

If the check reports that the Docker daemon is not running, start Docker Desktop and wait for it to finish starting:

```
docker context use desktop-linux
docker desktop start
```

Then run the check again.

## Installation

- `brew install supabase/tap/supabase`
- `brew install docker` or install Docker Desktop from [here](https://www.docker.com/products/docker-desktop/)

## Running the tests

- `npm run test:full` - runs the full test suite, including database tests and unit tests. This will start the Supabase stack, reset the database, run the tests, and then stop the stack.
- `npm run test:watch` - runs the unit tests in watch mode, so that they re-run when you make changes to the code.