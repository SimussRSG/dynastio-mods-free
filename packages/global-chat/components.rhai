export const COMPONENTS = [
  #{
    name: "ChatPlayer",
    version: 1,
    fields: [
      #{ name: "uid", type: "string", default_value: "", max_length: 160 },
      #{ name: "nickname", type: "string", default_value: "", max_length: 128 },
      #{ name: "ready", type: "bool", default_value: false },
      #{ name: "x", type: "float", default_value: 0.0 },
      #{ name: "y", type: "float", default_value: 0.0 }
    ]
  }
];
