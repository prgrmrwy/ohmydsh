import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import * as jsxRuntime from 'react/jsx-runtime'

Object.assign(window, { React, ReactDOM: { ...ReactDOM, createRoot }, jsxRuntime })
